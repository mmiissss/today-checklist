'use strict';

/* ========================================================================
 * 今天也要好好的 · 每日清单 PWA
 * 结构：常量与状态 / 存储 / 工具 / 团子台词 / 渲染 / 事件 / 初始化
 * ===================================================================== */

/* ===== 旧浏览器基础补丁 ===== */
if (window.NodeList && !NodeList.prototype.forEach) {
  NodeList.prototype.forEach = Array.prototype.forEach;
}

if (!Element.prototype.matches) {
  Element.prototype.matches = Element.prototype.msMatchesSelector || Element.prototype.webkitMatchesSelector;
}

if (!Element.prototype.closest) {
  Element.prototype.closest = function (selector) {
    let node = this;
    while (node && node.nodeType === 1) {
      if (node.matches && node.matches(selector)) return node;
      node = node.parentElement;
    }
    return null;
  };
}

/* ===== 常量 ===== */
const STORAGE_KEY = 'daily-checkin-v1';
const BACKUP_KEY = 'daily-checkin-v1-backup';
const APP_VERSION = '1.1.0';
const DAY_MS = 24 * 60 * 60 * 1000;

const DEFAULT_SETTINGS = {
  dayStartHour: 4,
  notifications: false,
  reminderTime: '20:00',
  lastBackupAt: null,
  bannerDismissedDate: null,
  lastNotifiedDate: null
};

/* ===== 运行时状态 ===== */
let state = null;
let storageAvailable = true;

const ui = {
  page: 'today',
  editingId: null,
  completedOpen: false,
  newTaskId: null,
  longExpanded: false,
  longCompletedOpen: false,
  longEditingId: null,
  historyDate: null,
  lastLine: {},
  lastTip: null,
  companionTimer: null,
  happyTimer: null,
  reminderTimer: null,
  clickCount: 0,
  clickTimer: null
};

/* ===== 默认数据 ===== */
function createDefaultState() {
  return {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    tasks: []
  };
}

/* ========================================================================
 * 存储层
 * ===================================================================== */
function checkStorage() {
  try {
    const probe = '__daily_checkin_probe__';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    storageAvailable = true;
  } catch (err) {
    storageAvailable = false;
  }
  return storageAvailable;
}

function normalizeReminderTime(value) {
  const match = String(value || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return `${pad2(hour)}:${pad2(minute)}`;
}

function normalizeState(raw) {
  const base = createDefaultState();
  if (!raw || typeof raw !== 'object') return base;

  const settings = { ...DEFAULT_SETTINGS, ...(raw.settings || {}) };
  const hour = Number(settings.dayStartHour);
  settings.dayStartHour = Number.isInteger(hour) && hour >= 0 && hour <= 6 ? hour : 4;
  settings.reminderTime = normalizeReminderTime(settings.reminderTime) || '20:00';
  settings.notifications = Boolean(settings.notifications);
  settings.lastBackupAt = typeof settings.lastBackupAt === 'string' ? settings.lastBackupAt : null;
  settings.bannerDismissedDate = typeof settings.bannerDismissedDate === 'string' ? settings.bannerDismissedDate : null;
  settings.lastNotifiedDate = typeof settings.lastNotifiedDate === 'string' ? settings.lastNotifiedDate : null;

  const tasks = Array.isArray(raw.tasks) ? raw.tasks.map(normalizeTask).filter(Boolean) : [];
  return { version: 1, settings, tasks };
}

function normalizeTask(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : '';
  if (!title) return null;

  const createdAt = isValidDateString(raw.createdAt) ? raw.createdAt : new Date().toISOString();
  const type = raw.type === 'long' ? 'long' : 'daily';
  const due = typeof raw.due === 'string' && raw.due ? raw.due.slice(0, 16) : null;
  const longDue = due && /^\d{4}-\d{2}-\d{2}$/.test(due.slice(0, 10)) ? due.slice(0, 10) : null;
  const checkins = type === 'long' && Array.isArray(raw.checkins)
    ? raw.checkins.filter((key) => /^\d{4}-\d{2}-\d{2}$/.test(key)).filter((key, index, list) => list.indexOf(key) === index)
    : [];

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
    title,
    type,
    starred: type === 'long' ? false : Boolean(raw.starred),
    due: type === 'long' ? longDue : due,
    checkins,
    createdAt,
    updatedAt: isValidDateString(raw.updatedAt) ? raw.updatedAt : createdAt,
    completedAt: isValidDateString(raw.completedAt) ? raw.completedAt : null,
    carriedOver: type === 'long' ? false : Boolean(raw.carriedOver)
  };
}

function isValidDateString(value) {
  if (typeof value !== 'string' || !value) return false;
  return !Number.isNaN(new Date(value).getTime());
}

function loadState() {
  if (!checkStorage()) {
    showStorageWarning();
    return createDefaultState();
  }

  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return normalizeState(JSON.parse(raw));
  } catch (err) {
    console.warn('读取主数据失败，尝试本地备份。', err);
  }

  try {
    const backup = localStorage.getItem(BACKUP_KEY);
    if (backup) {
      const restored = normalizeState(JSON.parse(backup));
      setTimeout(() => showToast('已从本地备份恢复设置和数据'), 600);
      return restored;
    }
  } catch (err) {
    console.warn('读取本地备份失败。', err);
  }

  return createDefaultState();
}

function saveState() {
  if (!storageAvailable) return;
  try {
    const serialized = JSON.stringify(state);
    const previous = localStorage.getItem(STORAGE_KEY);
    if (previous && previous !== serialized) {
      localStorage.setItem(BACKUP_KEY, previous);
    }
    localStorage.setItem(STORAGE_KEY, serialized);
  } catch (err) {
    showToast('保存失败，请检查浏览器存储空间');
  }
}

function showStorageWarning() {
  const el = document.getElementById('storage-warning');
  if (el) el.hidden = false;
}

/* ========================================================================
 * 时间与日期
 * ===================================================================== */
function pad2(n) {
  return n < 10 ? '0' + n : String(n);
}

function dateKeyLocal(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** 按「一天开始时间」计算逻辑日期，凌晨任务归到前一天 */
function logicalDateKey(input) {
  const date = input instanceof Date ? input : new Date(input);
  const shifted = new Date(date.getTime() - (state.settings.dayStartHour || 0) * 60 * 60 * 1000);
  return dateKeyLocal(shifted);
}

function todayLogicalKey() {
  return logicalDateKey(new Date());
}

function parseDateKey(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, m - 1, d, 12, 0, 0, 0);
}

function addDaysToKey(key, n) {
  const date = parseDateKey(key);
  date.setDate(date.getDate() + n);
  return dateKeyLocal(date);
}

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function weekdayCN(key) {
  return `周${WEEKDAYS[parseDateKey(key).getDay()]}`;
}

function formatMonthDay(key) {
  const date = parseDateKey(key);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function formatShortDate(iso) {
  const date = new Date(iso);
  return `${date.getMonth() + 1}月${date.getDate()}日 ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function dueEndTime(due) {
  if (!due) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    const [y, m, d] = due.split('-').map(Number);
    return new Date(y, m - 1, d, 23, 59, 59, 999).getTime();
  }
  const time = new Date(due).getTime();
  return Number.isNaN(time) ? null : time;
}

function isTaskOverdue(task) {
  if (!task || !task.due || task.completedAt) return false;
  const end = dueEndTime(task.due);
  return end !== null && Date.now() > end;
}

function dueLabel(due) {
  if (!due) return '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(due)) {
    const date = new Date(due);
    if (Number.isNaN(date.getTime())) return '';
    return `${date.getMonth() + 1}月${date.getDate()}日 ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
  }
  const today = dateKeyLocal(new Date());
  if (due === today) return '今天截止';
  if (due === addDaysToKey(today, 1)) return '明天截止';
  const date = parseDateKey(due);
  return date.getFullYear() === new Date().getFullYear()
    ? `${date.getMonth() + 1}月${date.getDate()}日截止`
    : `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日截止`;
}

function greetingInfo(now) {
  const h = (now || new Date()).getHours();
  if (h >= 5 && h < 11) return { label: '早上好', group: 'morning' };
  if (h >= 11 && h < 14) return { label: '中午好', group: 'noon' };
  if (h >= 14 && h < 18) return { label: '下午好', group: 'afternoon' };
  if (h >= 18 && h < 23) return { label: '晚上好', group: 'evening' };
  return { label: '夜深了', group: 'night' };
}

/* ========================================================================
 * 通用工具
 * ===================================================================== */
function uid() {
  return `t${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
  });
}

function pickLine(group) {
  const list = LINES[group] || [];
  if (!list.length) return '';
  const last = ui.lastLine[group];
  let pool = list.filter((line) => line !== last);
  if (!pool.length) pool = list;
  const line = pool[Math.floor(Math.random() * pool.length)];
  ui.lastLine[group] = line;
  return line;
}

function pickTip() {
  const group = greetingInfo().group;
  const pool = (TIPS[group] || []).concat(TIPS.any);
  let candidates = pool.filter((tip) => tip !== ui.lastTip);
  if (!candidates.length) candidates = pool;
  const tip = candidates[Math.floor(Math.random() * candidates.length)];
  ui.lastTip = tip;
  return tip;
}

function findTask(id) {
  return state.tasks.find((task) => task.id === id) || null;
}

function isLongTask(task) {
  return task.type === 'long';
}

function dailyTasks() {
  return state.tasks.filter((task) => !isLongTask(task));
}

function activeTasks() {
  return dailyTasks().filter((task) => !task.completedAt);
}

function completedTasks() {
  return dailyTasks().filter((task) => task.completedAt);
}

function activeLongTasks() {
  return state.tasks.filter((task) => isLongTask(task) && !task.completedAt);
}

function completedLongTasks() {
  return state.tasks.filter((task) => isLongTask(task) && task.completedAt);
}

function starredTasks() {
  return activeTasks().filter((task) => task.starred);
}

function dueSortValue(task) {
  const end = dueEndTime(task.due);
  return end === null ? Number.POSITIVE_INFINITY : end;
}

function sortTasks(list) {
  return [...list].sort((a, b) => {
    if (a.starred !== b.starred) return a.starred ? -1 : 1;
    const aDue = dueSortValue(a);
    const bDue = dueSortValue(b);
    if (aDue !== bDue) return aDue - bDue;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}

function scrollToElement(el) {
  if (!el) return;
  el.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

/* ========================================================================
 * 团子台词
 * ===================================================================== */
const LINES = {
  morning: [
    '早上好呀，今天也慢慢来，先把最重要的一件挑出来',
    '早安，先把最想完成的那件事写上，今天就有方向了',
    '早上好，喝口水，我们一件一件来',
    '新的一天，团子已经把耳朵竖起来等你啦',
    '早上好，昨天的疲惫就留在昨天吧',
    '今天也不用很厉害，完成一件就很好'
  ],
  noon: [
    '中午啦，记得吃口热乎的，再继续也不迟',
    '午安，先休息一下，任务不会跑掉的',
    '到饭点啦，吃饱了才有力气打勾',
    '中午好，上午做不完的，下午还有机会',
    '团子也要打个盹，你也歇一会儿吧',
    '吃过饭再回来，清单会乖乖等你'
  ],
  afternoon: [
    '下午好，喝口水，我们再把剩下的一点点做完',
    '下午容易犯困，先做一件小的热热身',
    '已经走了这么远，剩下的慢慢收尾就好',
    '下午好，要不要先看看今天必做还剩几件',
    '团子陪你，把最不想做的那件先摆出来',
    '今天的进度条，又往前走了一点点'
  ],
  evening: [
    '晚上好，今天已经做得很不错了',
    '天黑了，把没做完的留给明天也没关系',
    '晚上好，检查一下今天还有什么必须做的',
    '忙了一天，先夸夸自己再继续',
    '夜晚适合收尾，也适合早点休息',
    '今天想完成的事，完成一件就少一件'
  ],
  night: [
    '呼啊……都这个点了，明天的事交给明天的你吧',
    '这么晚还不睡吗，团子都快打瞌睡了',
    '夜深了，今天到这儿就很好',
    '再不睡，团子要先睡着啦',
    '睡前把明天必做的标一颗星，就可以安心了',
    '明天再做也来得及，先把自己照顾好'
  ],
  happy: [
    '咔哒，一件搞定，团子的小爪爪给你鼓掌',
    '又轻了一点，今天的你超棒',
    '做完啦，要不要奖励自己发个呆',
    '这一勾下去，今天就更轻一点了',
    '完成一件，团子给你转个圈',
    '好耶，清单又短了一点点'
  ],
  worried: [
    '这条已经过期啦……要不要现在补上，团子陪你',
    '有点多也没关系，先挑最小的一件开始',
    '别怕，挑一件先做就好',
    '过期不代表失败，今天补上也算数',
    '团子有点担心，要不先处理最急的那件',
    '慢慢来，把最靠近截止日期的先做掉'
  ],
  sleepy: [
    '这么晚还不睡吗，团子都快打瞌睡了',
    '明天再做也来得及，先把自己照顾好',
    '呼啊……都这个点了，明天的事交给明天的你吧',
    '夜深了，今天到这儿就很好',
    '再不睡，团子要先睡着啦',
    '睡前把明天必做的标一颗星就好'
  ],
  surprised: [
    '哇，被你戳到了，耳朵都竖起来啦',
    '诶，还想再戳一下吗',
    '吓、吓一跳，团子的呆毛都翘起来了',
    '你怎么又点我呀',
    '在的在的，团子一直在这儿',
    '戳戳可以，轻一点哦'
  ],
  shy: [
    '别、别一直盯着看啦……',
    '再夸我，我可要躲起来咯',
    '被戳到第五下，团子有点不好意思',
    '唔……小爪爪挡一下脸',
    '你你你，今天怎么这么爱逗我',
    '好啦好啦，团子害羞了'
  ],
  celebrate: [
    '全部完成啦，今天的你闪闪发光',
    '清单清空，团子转个圈给你看',
    '今天也好好照顾自己了，真棒'
  ],
  hidden: [
    '其实……团子最喜欢你认真打勾的样子。',
    '偷偷告诉你，今天也是值得被记住的一天。',
    '谢谢你今天也没有放弃，团子都看见了。'
  ]
};

/* 团子的温馨提示：按时段挑选，另加一组通用提示 */
const TIPS = {
  morning: [
    '先喝一杯温水，胃和嗓子都会舒服一点',
    '别忘了吃早饭，空着肚子忙容易没力气',
    '出门前看一眼天气，别让自己着凉',
    '早上光线好，把最费脑的事放在上午吧',
    '先伸个懒腰，再开始也不迟'
  ],
  noon: [
    '到饭点了，先吃饭，任务真的不会跑',
    '吃完饭坐一会儿再继续，不用马上回到屏幕前',
    '中午眯十分钟，下午会清醒很多',
    '记得喝口水，上午说的话有点多吧',
    '别随便对付午饭，胃会记得的'
  ],
  afternoon: [
    '眼睛看屏幕久了，看看窗外十秒再回来',
    '站起来走两步，肩膀和腰都会松一点',
    '下午容易困，喝口水，慢慢来',
    '手指打字累了，转一转手腕',
    '如果有点烦，先深呼吸三次'
  ],
  evening: [
    '晚饭别吃太撑，睡前会轻松一点',
    '今天已经做得够多了，剩下的可以留给明天',
    '把灯光调暖一点，眼睛会舒服些',
    '坐了一天，靠墙站一会儿，伸伸背',
    '回家路上慢一点，不差这几分钟'
  ],
  night: [
    '该准备睡了，手机放远一点吧',
    '睡前喝一小口水就好，别喝太多',
    '明天的事交给明天的你，先睡吧',
    '把屏幕调暗一点，眼睛也该休息了',
    '如果还在忙，做完手上这一件就收工吧'
  ],
  any: [
    '先喝口水吧，温的更好',
    '肩膀是不是有点紧？耸一耸，再放下来',
    '深呼吸三次，再继续也不迟',
    '坐久了就站起来走两步，团子等你回来',
    '别憋着，去趟洗手间再回来',
    '腰后面垫个小靠垫会舒服一点',
    '今天晒太阳了吗？没有的话去窗边站一会儿',
    '再忙也要吃口东西，别空着肚子硬撑',
    '手腕酸的话，停下来转一转',
    '如果今天很难，就先完成最小的一件',
    '完成一件就伸个懒腰，别一直绷着',
    '水杯空了就去接一杯，顺便走两步'
  ]
};

/* ========================================================================
 * 团子形象（内联 SVG）
 * ===================================================================== */
const COMPANION_SVG = `
<svg viewBox="0 0 220 220" role="img" aria-label="陪伴角色团子">
  <g class="tuanzi-body">
    <ellipse cx="110" cy="205" rx="48" ry="7" fill="#F1E6DA" opacity="0.75"></ellipse>

    <circle cx="169" cy="168" r="12" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3"></circle>

    <circle cx="70" cy="52" r="19" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3"></circle>
    <circle cx="70" cy="52" r="10" fill="#FFB7A8" stroke="none"></circle>
    <circle cx="150" cy="52" r="19" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3"></circle>
    <circle cx="150" cy="52" r="10" fill="#FFB7A8" stroke="none"></circle>

    <ellipse cx="110" cy="160" rx="54" ry="43" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3"></ellipse>

    <ellipse cx="88" cy="195" rx="13" ry="8" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3"></ellipse>
    <ellipse cx="132" cy="195" rx="13" ry="8" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3"></ellipse>

    <ellipse cx="110" cy="96" rx="64" ry="60" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3"></ellipse>

    <path d="M108 40 C 101 27, 111 18, 123 23" fill="none" stroke="#C9A88E" stroke-width="3" stroke-linecap="round"></path>

    <ellipse cx="74" cy="115" rx="12" ry="7" fill="#FFB7A8" opacity="0.62" stroke="none"></ellipse>
    <ellipse cx="146" cy="115" rx="12" ry="7" fill="#FFB7A8" opacity="0.62" stroke="none"></ellipse>
    <g class="blush-strong" opacity="0">
      <ellipse cx="74" cy="115" rx="13" ry="8" fill="#FF9E8A" opacity="0.72" stroke="none"></ellipse>
      <ellipse cx="146" cy="115" rx="13" ry="8" fill="#FF9E8A" opacity="0.72" stroke="none"></ellipse>
    </g>

    <ellipse cx="62" cy="158" rx="11" ry="14" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3" transform="rotate(-12 62 158)"></ellipse>
    <ellipse cx="158" cy="158" rx="11" ry="14" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3" transform="rotate(12 158 158)"></ellipse>

    <g class="hairpin">
      <circle cx="54" cy="62" r="12" fill="#FFE2A8" stroke="none"></circle>
      <circle cx="70" cy="58" r="12" fill="#FFE2A8" stroke="none"></circle>
      <circle cx="72" cy="74" r="12" fill="#FFE2A8" stroke="none"></circle>
      <circle cx="56" cy="78" r="12" fill="#FFE2A8" stroke="none"></circle>
      <circle cx="48" cy="72" r="12" fill="#FFE2A8" stroke="none"></circle>
      <circle cx="61" cy="69" r="6" fill="#FF9E8A" stroke="none"></circle>
    </g>

    <g class="eye-open eyes-calm">
      <g class="pupil">
        <circle cx="88" cy="96" r="9" fill="#4A4038" stroke="none"></circle>
        <circle cx="132" cy="96" r="9" fill="#4A4038" stroke="none"></circle>
        <circle cx="85" cy="93" r="3.2" fill="#FFFFFF" stroke="none"></circle>
        <circle cx="129" cy="93" r="3.2" fill="#FFFFFF" stroke="none"></circle>
        <circle cx="90" cy="99" r="1.4" fill="#FFFFFF" stroke="none"></circle>
        <circle cx="134" cy="99" r="1.4" fill="#FFFFFF" stroke="none"></circle>
      </g>
    </g>

    <g class="eyes-happy">
      <path d="M78 97 q10 -11 20 0" fill="none" stroke="#4A4038" stroke-width="3.4" stroke-linecap="round"></path>
      <path d="M122 97 q10 -11 20 0" fill="none" stroke="#4A4038" stroke-width="3.4" stroke-linecap="round"></path>
    </g>

    <g class="eyes-sleepy">
      <path d="M79 96 q9 6 18 0" fill="none" stroke="#4A4038" stroke-width="3.2" stroke-linecap="round"></path>
      <path d="M123 96 q9 6 18 0" fill="none" stroke="#4A4038" stroke-width="3.2" stroke-linecap="round"></path>
      <path d="M96 93 l-4 -5 M96 93 l-1 -6 M124 93 l-4 -5 M124 93 l-1 -6" fill="none" stroke="#4A4038" stroke-width="2" stroke-linecap="round"></path>
    </g>

    <g class="eyes-worried">
      <path d="M76 82 q9 2 17 7" fill="none" stroke="#4A4038" stroke-width="2.4" stroke-linecap="round"></path>
      <path d="M144 82 q-9 2 -17 7" fill="none" stroke="#4A4038" stroke-width="2.4" stroke-linecap="round"></path>
      <g class="pupil">
        <circle cx="88" cy="97" r="7" fill="#4A4038" stroke="none"></circle>
        <circle cx="132" cy="97" r="7" fill="#4A4038" stroke="none"></circle>
        <circle cx="85.5" cy="94.5" r="2.4" fill="#FFFFFF" stroke="none"></circle>
        <circle cx="129.5" cy="94.5" r="2.4" fill="#FFFFFF" stroke="none"></circle>
      </g>
    </g>

    <g class="eyes-surprised">
      <g class="pupil">
        <circle cx="88" cy="96" r="11" fill="#4A4038" stroke="none"></circle>
        <circle cx="132" cy="96" r="11" fill="#4A4038" stroke="none"></circle>
        <circle cx="84.5" cy="92.5" r="3.6" fill="#FFFFFF" stroke="none"></circle>
        <circle cx="128.5" cy="92.5" r="3.6" fill="#FFFFFF" stroke="none"></circle>
        <circle cx="91" cy="100" r="1.6" fill="#FFFFFF" stroke="none"></circle>
        <circle cx="135" cy="100" r="1.6" fill="#FFFFFF" stroke="none"></circle>
      </g>
    </g>

    <g class="eyes-shy">
      <g class="pupil">
        <circle cx="91" cy="97" r="8" fill="#4A4038" stroke="none"></circle>
        <circle cx="135" cy="97" r="8" fill="#4A4038" stroke="none"></circle>
        <circle cx="88.5" cy="94.5" r="2.8" fill="#FFFFFF" stroke="none"></circle>
        <circle cx="132.5" cy="94.5" r="2.8" fill="#FFFFFF" stroke="none"></circle>
      </g>
    </g>

    <g class="eye-closed">
      <path d="M79 96 q9 6 18 0" fill="none" stroke="#4A4038" stroke-width="3.2" stroke-linecap="round"></path>
      <path d="M123 96 q9 6 18 0" fill="none" stroke="#4A4038" stroke-width="3.2" stroke-linecap="round"></path>
    </g>

    <g class="mouth-calm">
      <path d="M99 116 q5.5 7 11 0 q5.5 7 11 0" fill="none" stroke="#4A4038" stroke-width="3" stroke-linecap="round"></path>
    </g>
    <g class="mouth-happy">
      <path d="M99 115 q11 16 22 0" fill="#4A4038" stroke="#4A4038" stroke-width="2" stroke-linejoin="round"></path>
      <ellipse cx="110" cy="120" rx="5" ry="3" fill="#FFB7A8" stroke="none"></ellipse>
    </g>
    <g class="mouth-sleepy">
      <circle cx="110" cy="119" r="3.2" fill="#4A4038" stroke="none"></circle>
    </g>
    <g class="mouth-worried">
      <path d="M101 120 q4.5 -5 9 0 q4.5 5 9 0" fill="none" stroke="#4A4038" stroke-width="2.8" stroke-linecap="round"></path>
    </g>
    <g class="mouth-surprised">
      <circle cx="110" cy="119" r="5.2" fill="#4A4038" stroke="none"></circle>
    </g>
    <g class="mouth-shy">
      <path d="M103 118 q7 6 14 0" fill="none" stroke="#4A4038" stroke-width="2.8" stroke-linecap="round"></path>
    </g>

    <g class="shy-paw" opacity="0">
      <ellipse cx="82" cy="112" rx="14" ry="18" fill="#FFF8EF" stroke="#C9A88E" stroke-width="3" transform="rotate(-16 82 112)"></ellipse>
      <path d="M76 108 q6 3 12 0" fill="none" stroke="#E4C9B3" stroke-width="2" stroke-linecap="round"></path>
    </g>

    <g class="zzz" fill="#8A7E73" font-family="sans-serif" font-weight="700">
      <text x="160" y="38" font-size="11">z</text>
      <text x="170" y="29" font-size="14">z</text>
      <text x="182" y="18" font-size="17">z</text>
    </g>
  </g>
</svg>`;

/* ========================================================================
 * 团子交互
 * ===================================================================== */
function injectCompanion() {
  const stage = document.getElementById('companion');
  if (stage && !stage.querySelector('svg')) {
    stage.innerHTML = COMPANION_SVG;
  }
}

/** 基础表情：困倦优先级高于担心 */
function baseExpression() {
  const hour = new Date().getHours();
  const start = state.settings.dayStartHour;
  if (hour >= 23 || hour < start) return 'sleepy';
  if (activeTasks().some(isTaskOverdue)) return 'worried';
  return 'calm';
}

function updateMoodDot(expr) {
  const dot = document.getElementById('mood-dot');
  if (!dot) return;
  dot.className = `mood-dot ${expr || 'calm'}`;
}

function setExpression(expr, duration) {
  const stage = document.getElementById('companion');
  if (!stage) return;
  stage.dataset.expression = expr;
  updateMoodDot(expr);
  if (ui.companionTimer) {
    clearTimeout(ui.companionTimer);
    ui.companionTimer = null;
  }
  if (duration) {
    ui.companionTimer = setTimeout(() => {
      const base = baseExpression();
      stage.dataset.expression = base;
      updateMoodDot(base);
      ui.companionTimer = null;
    }, duration);
  }
}

function refreshCompanionExpression() {
  setExpression(baseExpression());
}

function setBubble(text, animate) {
  const bubble = document.getElementById('companion-bubble');
  if (!bubble || !text) return;
  bubble.textContent = text;
  if (animate !== false) {
    bubble.classList.remove('is-swapping');
    void bubble.offsetWidth;
    bubble.classList.add('is-swapping');
  }
}

function triggerHappy() {
  setExpression('happy', 3000);
  setBubble(pickLine('happy'));
  spawnHearts(5);
}

function spawnHearts(count) {
  const stage = document.getElementById('companion');
  const layer = document.getElementById('confetti-layer');
  if (!stage || !layer) return;
  const rect = stage.getBoundingClientRect();
  for (let i = 0; i < count; i += 1) {
    const heart = document.createElement('span');
    heart.className = 'heart';
    heart.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M12 21s-7.3-4.7-9.4-9A5.3 5.3 0 0 1 12 6.1 5.3 5.3 0 0 1 21.4 12c-2.1 4.3-9.4 9-9.4 9z"></path></svg>';
    heart.style.left = `${rect.left + rect.width / 2 - 9 + (Math.random() - 0.5) * 70}px`;
    heart.style.top = `${rect.top + rect.height * 0.35 + (Math.random() - 0.5) * 40}px`;
    heart.style.setProperty('--drift', `${(Math.random() - 0.5) * 40}px`);
    heart.style.animationDelay = `${i * 0.05}s`;
    layer.appendChild(heart);
    setTimeout(() => heart.remove(), 1500);
  }
}

function spawnConfetti(count) {
  const layer = document.getElementById('confetti-layer');
  if (!layer) return;
  const colors = ['#FF9E8A', '#FFD9CF', '#9FD8C6', '#FFE2A8', '#F07C67', '#B9C7F0'];
  for (let i = 0; i < count; i += 1) {
    const piece = document.createElement('span');
    piece.className = 'confetti';
    piece.style.left = `${Math.random() * 100}%`;
    piece.style.background = colors[i % colors.length];
    piece.style.width = `${6 + Math.random() * 5}px`;
    piece.style.height = `${9 + Math.random() * 6}px`;
    piece.style.animationDelay = `${Math.random() * 0.2}s`;
    piece.style.setProperty('--drift', `${(Math.random() - 0.5) * 120}px`);
    layer.appendChild(piece);
    setTimeout(() => piece.remove(), 2000);
  }
}

function celebrate() {
  const stage = document.getElementById('companion');
  if (stage) {
    stage.classList.add('is-celebrating');
    setTimeout(() => stage.classList.remove('is-celebrating'), 1300);
  }
  spawnConfetti(30);
  setExpression('happy', 3400);
  setBubble(pickLine('celebrate'));
}

function onCompanionClick() {
  ui.clickCount += 1;
  if (ui.clickTimer) clearTimeout(ui.clickTimer);
  ui.clickTimer = setTimeout(() => { ui.clickCount = 0; }, 1600);

  if (ui.clickCount >= 5) {
    ui.clickCount = 0;
    const stage = document.getElementById('companion');
    if (stage) {
      stage.classList.add('is-flipping');
      setTimeout(() => stage.classList.remove('is-flipping'), 1300);
    }
    setExpression('shy', 2200);
    setBubble(pickLine('hidden'));
    return;
  }

  if (Math.random() < 0.55) {
    setExpression('happy', 2200);
    setBubble(`团子小提示：${pickTip()}`);
  } else {
    setExpression('surprised', 2000);
    setBubble(pickLine('surprised'));
  }
}

/* ========================================================================
 * 浮条与弹窗
 * ===================================================================== */
function showToast(message, actionLabel, action, duration) {
  const stack = document.getElementById('toast-stack');
  if (!stack) return;
  const toast = document.createElement('div');
  toast.className = 'toast';
  const text = document.createElement('span');
  text.textContent = message;
  toast.appendChild(text);

  let timer = null;
  const remove = () => {
    if (timer) clearTimeout(timer);
    if (!toast.isConnected) return;
    toast.classList.add('is-leaving');
    setTimeout(() => toast.remove(), 200);
  };

  if (actionLabel && typeof action === 'function') {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = actionLabel;
    btn.addEventListener('click', () => {
      action();
      remove();
    });
    toast.appendChild(btn);
  }

  stack.appendChild(toast);
  timer = setTimeout(remove, duration || 3000);
}

let modalEscHandler = null;

function closeModal() {
  const root = document.getElementById('modal-root');
  if (root) root.innerHTML = '';
  if (modalEscHandler) {
    document.removeEventListener('keydown', modalEscHandler);
    modalEscHandler = null;
  }
}

function openModal(options) {
  const root = document.getElementById('modal-root');
  if (!root) return;
  closeModal();

  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';

  const modal = document.createElement('div');
  modal.className = 'modal';
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');

  const title = document.createElement('h3');
  title.textContent = options.title || '';
  modal.appendChild(title);

  if (options.message) {
    const message = document.createElement('p');
    message.textContent = options.message;
    modal.appendChild(message);
  }

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  (options.buttons || []).forEach((btn) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = btn.primary ? 'primary-btn' : (btn.danger ? 'danger-btn' : 'soft-btn');
    button.textContent = btn.label;
    button.addEventListener('click', () => {
      closeModal();
      if (typeof btn.onClick === 'function') btn.onClick();
    });
    actions.appendChild(button);
  });
  modal.appendChild(actions);
  overlay.appendChild(modal);

  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) closeModal();
  });

  modalEscHandler = (event) => {
    if (event.key === 'Escape') closeModal();
  };
  document.addEventListener('keydown', modalEscHandler);

  root.appendChild(overlay);
  const firstButton = actions.querySelector('button');
  if (firstButton) firstButton.focus();
}

/* ========================================================================
 * DOM 引用
 * ===================================================================== */
const dom = {
  storageWarning: document.getElementById('storage-warning'),
  greetingLabel: document.getElementById('greeting-label'),
  greetingSub: document.getElementById('greeting-sub'),
  bubble: document.getElementById('companion-bubble'),
  companion: document.getElementById('companion'),
  moodDot: document.getElementById('mood-dot'),
  progressDone: document.getElementById('progress-done'),
  progressTotal: document.getElementById('progress-total'),
  progressNote: document.getElementById('progress-note'),
  ringValue: document.getElementById('ring-value'),
  banner: document.getElementById('today-banner'),
  bannerText: document.getElementById('banner-text'),
  bannerView: document.getElementById('banner-view'),
  bannerClose: document.getElementById('banner-close'),
  quickAdd: document.getElementById('quick-add'),
  quickInput: document.getElementById('quick-input'),
  quickStar: document.getElementById('quick-star'),
  quickDate: document.getElementById('quick-date'),
  quickDateHint: document.getElementById('quick-date-hint'),
  quickDateText: document.getElementById('quick-date-text'),
  quickDateClear: document.getElementById('quick-date-clear'),
  mustdoSection: document.getElementById('mustdo-section'),
  mustdoList: document.getElementById('mustdo-list'),
  mustdoCount: document.getElementById('mustdo-count'),
  mustdoEmpty: document.getElementById('mustdo-empty'),
  taskList: document.getElementById('task-list'),
  activeSummary: document.getElementById('active-summary'),
  todayEmpty: document.getElementById('today-empty'),
  completedToggle: document.getElementById('completed-toggle'),
  completedList: document.getElementById('completed-list'),
  completedCount: document.getElementById('completed-count'),
  longList: document.getElementById('long-list'),
  longCount: document.getElementById('long-count'),
  longEmpty: document.getElementById('long-empty'),
  longExpand: document.getElementById('long-expand'),
  longAddToggle: document.getElementById('long-add-toggle'),
  longAddForm: document.getElementById('long-add-form'),
  longInput: document.getElementById('long-input'),
  longDate: document.getElementById('long-date'),
  longCancel: document.getElementById('long-cancel'),
  longCompletedWrap: document.getElementById('long-completed-wrap'),
  longCompletedToggle: document.getElementById('long-completed-toggle'),
  longCompletedList: document.getElementById('long-completed-list'),
  longCompletedCount: document.getElementById('long-completed-count'),
  statsGrid: document.getElementById('stats-grid'),
  heatmap: document.getElementById('heatmap'),
  heatmapReadout: document.getElementById('heatmap-readout'),
  timeline: document.getElementById('timeline'),
  clearHistoryFilter: document.getElementById('clear-history-filter'),
  notifyToggle: document.getElementById('set-notifications'),
  notifyDesc: document.getElementById('notify-desc'),
  reminderTime: document.getElementById('set-reminder-time'),
  dayStart: document.getElementById('set-day-start'),
  backupTip: document.getElementById('backup-tip'),
  lastBackupText: document.getElementById('last-backup-text'),
  exportBtn: document.getElementById('export-btn'),
  importBtn: document.getElementById('import-btn'),
  importFile: document.getElementById('import-file'),
  clearBtn: document.getElementById('clear-btn'),
  copyLinkBtn: document.getElementById('copy-link-btn'),
  toastStack: document.getElementById('toast-stack'),
  confettiLayer: document.getElementById('confetti-layer')
};

const STAR_SVG = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M12 3.6l2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.8l5.9-.9z"></path></svg>';
const CHECK_SVG = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"></path></svg>';
const DELETE_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M5 7h14M10 7V5.5A1.5 1.5 0 0 1 11.5 4h1A1.5 1.5 0 0 1 14 5.5V7M7.5 7l.8 11.2A2 2 0 0 0 10.3 20h3.4a2 2 0 0 0 2-1.8L16.5 7"></path><path d="M10.5 11v5M13.5 11v5"></path></svg>';
const EDIT_SVG = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l4.2-1 10-10a2.1 2.1 0 0 0-3-3l-10 10L4 20z"></path><path d="M13.5 6.5l3 3"></path></svg>';

/* ========================================================================
 * 今日页渲染
 * ===================================================================== */
function completedTodayTasks() {
  const today = todayLogicalKey();
  return completedTasks()
    .filter((task) => logicalDateKey(task.completedAt) === today)
    .sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
}

function metaHtml(task, completed) {
  const items = [];
  if (task.due) {
    const overdue = isTaskOverdue(task);
    items.push(`<span class="pill ${overdue ? 'pill-danger' : ''}">${escapeHtml(dueLabel(task.due))}</span>`);
  }
  if (isTaskOverdue(task)) {
    items.push('<span class="pill pill-danger">已过期</span>');
  }
  if (task.carriedOver && !completed) {
    items.push('<span class="pill pill-carry">昨天顺延</span>');
  }
  return items.length ? `<span class="task-meta">${items.join('')}</span>` : '';
}

function taskRowHtml(task, completed) {
  if (ui.editingId === task.id) return editRowHtml(task);

  const done = Boolean(completed);
  const highlight = ui.newTaskId === task.id ? ' is-new' : '';
  return `
    <div class="task${done ? ' is-done' : ''}${highlight}" data-id="${task.id}">
      <button type="button" class="checkbox" data-action="toggle" aria-pressed="${done}"
              aria-label="${done ? '取消完成' : '完成'}任务：${escapeHtml(task.title)}">
        ${CHECK_SVG}
      </button>
      <div class="task-main" data-action="edit" role="button" tabindex="0" aria-label="编辑任务：${escapeHtml(task.title)}">
        <span class="task-title">${escapeHtml(task.title)}</span>
        ${metaHtml(task, done)}
      </div>
      <div class="task-actions">
        <button type="button" class="task-icon-btn${task.starred ? ' is-starred' : ''}" data-action="star"
                aria-label="${task.starred ? '取消今日必做' : '标为今日必做'}" aria-pressed="${task.starred}">
          ${STAR_SVG}
        </button>
        <button type="button" class="task-icon-btn delete" data-action="delete" aria-label="删除任务：${escapeHtml(task.title)}">
          ${DELETE_SVG}
        </button>
      </div>
    </div>`;
}

function editRowHtml(task) {
  const dueValue = task.due && /^\d{4}-\d{2}-\d{2}/.test(task.due) ? task.due.slice(0, 10) : '';
  return `
    <div class="task task-editing" data-id="${task.id}">
      <input class="edit-input" id="edit-title-${task.id}" type="text" maxlength="120"
             value="${escapeHtml(task.title)}" aria-label="任务标题">
      <div class="edit-row">
        <input class="edit-date" id="edit-date-${task.id}" type="date" value="${dueValue}" aria-label="截止日期">
        <span class="edit-spacer"></span>
        <button type="button" class="soft-btn" data-action="cancel-edit">取消</button>
        <button type="button" class="primary-btn" data-action="save-edit">保存</button>
      </div>
    </div>`;
}

function renderToday() {
  const active = activeTasks();
  const starred = sortTasks(active.filter((task) => task.starred));
  const others = sortTasks(active.filter((task) => !task.starred));
  const doneToday = completedTodayTasks();

  dom.greetingSub.textContent = `${formatMonthDay(todayLogicalKey())} · ${weekdayCN(todayLogicalKey())}`;

  dom.mustdoList.innerHTML = starred.map((task) => taskRowHtml(task, false)).join('');
  dom.mustdoEmpty.hidden = starred.length > 0;
  dom.mustdoCount.textContent = String(starred.length);

  if (others.length) {
    dom.taskList.innerHTML = others.map((task) => taskRowHtml(task, false)).join('');
  } else if (active.length) {
    dom.taskList.innerHTML = '<p class="empty-hint">其他任务为空，今天只剩上面的必做啦。</p>';
  } else {
    dom.taskList.innerHTML = '';
  }
  dom.activeSummary.textContent = `${active.length} 件待完成`;
  dom.todayEmpty.hidden = active.length > 0;

  const emptyTitle = dom.todayEmpty.querySelector('.empty-title');
  const emptyDesc = dom.todayEmpty.querySelector('.empty-desc');
  if (doneToday.length) {
    emptyTitle.textContent = '今天的任务都完成啦';
    emptyDesc.textContent = '清单清空，团子替你开心。';
  } else {
    emptyTitle.textContent = '今天还没有安排';
    emptyDesc.textContent = '先写下一件小事吧，团子在这里等你。';
  }

  dom.completedCount.textContent = String(doneToday.length);
  dom.completedList.innerHTML = doneToday.map((task) => taskRowHtml(task, true)).join('');
  dom.completedList.hidden = !ui.completedOpen;
  dom.completedToggle.classList.toggle('is-open', ui.completedOpen);
  dom.completedToggle.setAttribute('aria-expanded', String(ui.completedOpen));

  renderProgress(active, doneToday);
  renderBanner();
  updateQuickDateHint();

  if (!ui.companionTimer) refreshCompanionExpression();
  focusEditingInput();
}

function renderProgress(active, doneToday) {
  const total = active.length + doneToday.length;
  const done = doneToday.length;
  const ratio = total > 0 ? done / total : 0;
  const circumference = 2 * Math.PI * 52;

  dom.progressDone.textContent = String(done);
  dom.progressTotal.textContent = String(total);
  dom.progressNote.textContent = `今天已完成 ${done} 件，还剩 ${active.length} 件`;
  dom.ringValue.style.strokeDasharray = String(circumference);
  dom.ringValue.style.strokeDashoffset = String(circumference * (1 - ratio));
}

function renderBanner() {
  const today = todayLogicalKey();
  const starred = starredTasks();
  const doneStarred = completedTasks().filter((task) => {
    return task.starred && logicalDateKey(task.completedAt) === today;
  }).length;
  const dismissed = state.settings.bannerDismissedDate === today;

  dom.banner.hidden = !(starred.length > 0 && !dismissed);
  dom.bannerText.textContent = `今天有 ${starred.length} 件必做，已完成 ${doneStarred} 件`;
}

function updateQuickDateHint() {
  const value = dom.quickDate.value;
  dom.quickDateHint.hidden = !value;
  if (value) {
    const label = dueLabel(value);
    dom.quickDateText.textContent = label.indexOf('截止') !== -1 ? label : `截止 ${label}`;
  }
}

function focusEditingInput() {
  if (!ui.editingId) return;
  const input = document.getElementById(`edit-title-${ui.editingId}`);
  if (input) {
    input.focus();
    const length = input.value.length;
    try {
      input.setSelectionRange(length, length);
    } catch (err) {
      /* 某些浏览器不支持，忽略 */
    }
  }
}

/* ========================================================================
 * 最近待办（长期任务）
 * ===================================================================== */
function longDueInfo(task) {
  if (!task.due) return { text: '未设截止', cls: 'pill' };
  const dueKey = task.due.slice(0, 10);
  const todayKey = dateKeyLocal(new Date());
  const diff = Math.round((parseDateKey(dueKey).getTime() - parseDateKey(todayKey).getTime()) / 86400000);

  if (diff < 0) return { text: `已过期 ${Math.abs(diff)} 天`, cls: 'pill pill-danger' };
  if (diff === 0) return { text: '今天到期', cls: 'pill pill-danger' };
  return { text: `还剩 ${diff} 天`, cls: 'pill' };
}

function longStreak(task) {
  const checked = new Set(task.checkins || []);
  let key = todayLogicalKey();
  if (!checked.has(key)) key = addDaysToKey(key, -1);

  let streak = 0;
  while (checked.has(key)) {
    streak += 1;
    key = addDaysToKey(key, -1);
    if (streak > 3650) break;
  }
  return streak;
}

function sortLongTasks(list) {
  return [...list].sort((a, b) => {
    const aDue = a.due ? dueEndTime(a.due) : Number.POSITIVE_INFINITY;
    const bDue = b.due ? dueEndTime(b.due) : Number.POSITIVE_INFINITY;
    if (aDue !== bDue) return aDue - bDue;
    return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
  });
}

function longDotsHtml(task) {
  const checked = new Set(task.checkins || []);
  const today = todayLogicalKey();
  let html = '';
  for (let i = 6; i >= 0; i -= 1) {
    const key = addDaysToKey(today, -i);
    html += `<span class="long-dot${checked.has(key) ? ' is-on' : ''}" title="${formatMonthDay(key)}"></span>`;
  }
  return html;
}

function longItemHtml(task) {
  if (ui.longEditingId === task.id) return longEditHtml(task);

  const due = longDueInfo(task);
  const checkedToday = (task.checkins || []).indexOf(todayLogicalKey()) !== -1;
  const streak = longStreak(task);
  const checkinCount = (task.checkins || []).length;

  return `
    <article class="long-item" data-id="${task.id}">
      <div class="long-top">
        <div class="long-main">
          <h3 class="long-title">${escapeHtml(task.title)}</h3>
          <div class="long-meta">
            <span class="${due.cls}">${due.text}</span>
            <span class="pill">${checkinCount ? `已推进 ${checkinCount} 天` : '尚未推进'}</span>
            ${streak > 1 ? `<span class="pill">连续 ${streak} 天</span>` : ''}
          </div>
        </div>
        <div class="long-actions">
          <button type="button" class="task-icon-btn" data-action="edit" aria-label="编辑长期计划：${escapeHtml(task.title)}">${EDIT_SVG}</button>
          <button type="button" class="task-icon-btn delete" data-action="delete" aria-label="删除长期计划：${escapeHtml(task.title)}">${DELETE_SVG}</button>
        </div>
      </div>
      <div class="long-progress-row">
        <div class="long-dots" aria-label="最近 7 天推进情况">${longDotsHtml(task)}</div>
        <span class="long-dots-label">最近 7 天</span>
      </div>
      <div class="long-bottom">
        <button type="button" class="checkin-btn${checkedToday ? ' is-checked' : ''}" data-action="checkin">
          ${checkedToday ? '今日已推进' : '今天推进'}
        </button>
        <button type="button" class="long-complete" data-action="complete">完成计划</button>
      </div>
    </article>`;
}

function longEditHtml(task) {
  const dueValue = task.due && /^\d{4}-\d{2}-\d{2}/.test(task.due) ? task.due.slice(0, 10) : '';
  return `
    <article class="long-item is-editing" data-id="${task.id}">
      <input class="edit-input" id="long-edit-title-${task.id}" type="text" maxlength="120"
             value="${escapeHtml(task.title)}" aria-label="长期任务标题">
      <div class="long-edit-row">
        <label class="long-date-label" for="long-edit-date-${task.id}">截止日期
          <input class="long-date" id="long-edit-date-${task.id}" type="date" value="${dueValue}" aria-label="截止日期">
        </label>
        <span class="edit-spacer"></span>
        <button type="button" class="soft-btn" data-action="cancel-edit">取消</button>
        <button type="button" class="primary-btn" data-action="save-edit">保存</button>
      </div>
    </article>`;
}

function completedLongItemHtml(task) {
  const completedKey = logicalDateKey(task.completedAt);
  return `
    <article class="long-item is-completed" data-id="${task.id}">
      <div class="long-main">
        <h3 class="long-title">${escapeHtml(task.title)}</h3>
        <div class="long-meta">
          <span class="pill">完成于 ${formatMonthDay(completedKey)}</span>
          <span class="pill">共推进 ${(task.checkins || []).length} 天</span>
        </div>
      </div>
      <button type="button" class="soft-btn restore-btn" data-action="restore">恢复</button>
    </article>`;
}

function renderLongTasks() {
  if (!dom.longList) return;

  const active = sortLongTasks(activeLongTasks());
  const completed = [...completedLongTasks()].sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
  const visible = ui.longExpanded ? active : active.slice(0, 5);

  dom.longCount.textContent = String(active.length);
  dom.longEmpty.hidden = active.length > 0;
  dom.longEmpty.textContent = completed.length
    ? '现在没有进行中的长期计划，完成的都在下面。'
    : '还没有长期计划，添加一个像「复习」这样的目标吧';
  dom.longList.innerHTML = visible.map(longItemHtml).join('');

  dom.longExpand.hidden = active.length <= 5;
  dom.longExpand.textContent = ui.longExpanded ? '收起' : `展开全部（${active.length}）`;

  dom.longCompletedWrap.hidden = completed.length === 0;
  dom.longCompletedCount.textContent = String(completed.length);
  dom.longCompletedList.innerHTML = completed.map(completedLongItemHtml).join('');
  dom.longCompletedList.hidden = !ui.longCompletedOpen;
  dom.longCompletedToggle.classList.toggle('is-open', ui.longCompletedOpen);
  dom.longCompletedToggle.setAttribute('aria-expanded', String(ui.longCompletedOpen));

  focusLongEditingInput();
}

function focusLongEditingInput() {
  if (!ui.longEditingId) return;
  const input = document.getElementById(`long-edit-title-${ui.longEditingId}`);
  if (input) {
    input.focus();
    const length = input.value.length;
    try {
      input.setSelectionRange(length, length);
    } catch (err) {
      /* 某些浏览器不支持，忽略 */
    }
  }
}

function renderGreeting() {
  const info = greetingInfo();
  const active = activeTasks();
  const starred = starredTasks();
  const done = completedTodayTasks();
  const doneStarred = done.filter((task) => task.starred).length;

  dom.greetingLabel.textContent = info.label;

  let summary;
  if (!active.length && !done.length) {
    summary = '今天还没有安排，先写下一件小事吧。';
  } else if (starred.length) {
    summary = `今天有 ${starred.length} 件必做，已完成 ${doneStarred} 件。`;
  } else if (!active.length && done.length) {
    summary = '今天的任务都完成啦，团子替你开心。';
  } else {
    summary = `今天有 ${active.length} 件待办，还没有标必做。`;
  }

  let bubble = `${pickLine(info.group)}。${summary}`;
  if (Math.random() < 0.4) {
    bubble += ` 团子小提示：${pickTip()}`;
  }
  setBubble(bubble, false);
}

function renderPage() {
  document.querySelectorAll('[data-view]').forEach((section) => {
    section.hidden = section.dataset.view !== ui.page;
  });

  document.querySelectorAll('.nav-btn, .bottom-btn').forEach((btn) => {
    const active = btn.dataset.page === ui.page;
    btn.classList.toggle('is-active', active);
    if (active) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });

  if (ui.page === 'today') renderToday();
  if (ui.page === 'history') renderHistory();
  if (ui.page === 'settings') renderSettings();
}

function renderAll() {
  renderToday();
  renderLongTasks();
  renderHistory();
  renderSettings();
  renderPage();
}

/* ========================================================================
 * 任务操作
 * ===================================================================== */
function setQuickStar(on) {
  dom.quickStar.classList.toggle('is-on', on);
  dom.quickStar.setAttribute('aria-pressed', String(on));
}

function addTask() {
  const title = dom.quickInput.value.trim();
  if (!title) {
    dom.quickAdd.classList.remove('is-shaking');
    void dom.quickAdd.offsetWidth;
    dom.quickAdd.classList.add('is-shaking');
    dom.quickInput.focus();
    return;
  }

  const now = new Date().toISOString();
  const task = {
    id: uid(),
    title: title.slice(0, 120),
    type: 'daily',
    starred: dom.quickStar.classList.contains('is-on'),
    due: dom.quickDate.value || null,
    checkins: [],
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    carriedOver: false
  };

  state.tasks.push(task);
  ui.newTaskId = task.id;
  saveState();

  dom.quickInput.value = '';
  dom.quickDate.value = '';
  setQuickStar(false);
  updateQuickDateHint();
  renderToday();

  const row = document.querySelector(`.task[data-id="${task.id}"]`);
  if (row) row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  setTimeout(() => {
    ui.newTaskId = null;
    const el = document.querySelector(`.task[data-id="${task.id}"]`);
    if (el) el.classList.remove('is-new');
  }, 1200);

  dom.quickInput.focus();
}

function toggleComplete(id, row) {
  const task = findTask(id);
  if (!task) return;

  if (task.completedAt) {
    task.completedAt = null;
    task.updatedAt = new Date().toISOString();
    saveState();
    renderToday();
    showToast('已恢复到待办');
    return;
  }

  const wasStarred = task.starred;
  const activeBefore = activeTasks().length;
  const starredBefore = starredTasks().length;

  if (row) row.classList.add('is-completing');

  setTimeout(() => {
    task.completedAt = new Date().toISOString();
    task.updatedAt = task.completedAt;
    saveState();
    renderToday();
    triggerHappy();

    showToast('已完成 1 件', '撤销', () => {
      const target = findTask(id);
      if (!target) return;
      target.completedAt = null;
      target.updatedAt = new Date().toISOString();
      saveState();
      renderToday();
      setBubble('好，先放回来。');
    }, 5000);

    if (activeBefore === 1 || (wasStarred && starredBefore === 1)) {
      celebrate();
    }
  }, 280);
}

function toggleStar(id) {
  const task = findTask(id);
  if (!task) return;
  task.starred = !task.starred;
  task.updatedAt = new Date().toISOString();
  saveState();
  renderToday();
  if (task.starred) showToast('已加入今日必做');
}

function deleteTask(id) {
  const index = state.tasks.findIndex((task) => task.id === id);
  if (index < 0) return;

  const removed = state.tasks.splice(index, 1)[0];
  if (ui.editingId === id) ui.editingId = null;
  saveState();
  renderToday();

  showToast('已删除 1 条任务', '撤销', () => {
    state.tasks.splice(Math.min(index, state.tasks.length), 0, removed);
    saveState();
    renderToday();
  }, 5000);
}

function startEdit(id) {
  if (!findTask(id)) return;
  ui.editingId = id;
  renderToday();
}

function cancelEdit() {
  ui.editingId = null;
  renderToday();
}

function saveEdit(id) {
  const task = findTask(id);
  if (!task) return;
  const input = document.getElementById(`edit-title-${id}`);
  const dateInput = document.getElementById(`edit-date-${id}`);
  const title = input ? input.value.trim() : task.title;

  if (!title) {
    showToast('标题不能为空');
    if (input) input.focus();
    return;
  }

  task.title = title.slice(0, 120);
  task.due = dateInput && dateInput.value ? dateInput.value : null;
  task.updatedAt = new Date().toISOString();
  ui.editingId = null;
  saveState();
  renderToday();
}

/* ========================================================================
 * 最近待办操作
 * ===================================================================== */
function closeLongAddForm() {
  dom.longAddForm.hidden = true;
  dom.longAddToggle.textContent = '添加';
  dom.longInput.value = '';
  dom.longDate.value = '';
}

function addLongTask() {
  const title = dom.longInput.value.trim();
  if (!title) {
    dom.longAddForm.classList.remove('is-shaking');
    void dom.longAddForm.offsetWidth;
    dom.longAddForm.classList.add('is-shaking');
    dom.longInput.focus();
    return;
  }

  const now = new Date().toISOString();
  const task = {
    id: uid(),
    title: title.slice(0, 120),
    type: 'long',
    starred: false,
    due: dom.longDate.value || null,
    checkins: [],
    createdAt: now,
    updatedAt: now,
    completedAt: null,
    carriedOver: false
  };

  state.tasks.push(task);
  saveState();

  closeLongAddForm();
  ui.longExpanded = false;
  renderLongTasks();

  let row = dom.longList.querySelector(`[data-id="${task.id}"]`);
  if (!row && activeLongTasks().length > 5) {
    ui.longExpanded = true;
    renderLongTasks();
    row = dom.longList.querySelector(`[data-id="${task.id}"]`);
  }
  if (row) row.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  showToast('已添加到最近待办');
}

function checkInLongTask(id) {
  const task = findTask(id);
  if (!task || !isLongTask(task) || task.completedAt) return;

  const today = todayLogicalKey();
  if ((task.checkins || []).indexOf(today) !== -1) {
    showToast('今天已经推进过啦', '撤销', () => {
      const target = findTask(id);
      if (!target) return;
      target.checkins = target.checkins.filter((key) => key !== today);
      target.updatedAt = new Date().toISOString();
      saveState();
      renderLongTasks();
    }, 4000);
    return;
  }

  task.checkins = (task.checkins || []).concat(today).sort();
  task.updatedAt = new Date().toISOString();
  saveState();
  renderLongTasks();
  triggerHappy();
  setBubble('今天也推进了一点点，慢慢来就好。');

  showToast('今天推进 +1', '撤销', () => {
    const target = findTask(id);
    if (!target) return;
    target.checkins = target.checkins.filter((key) => key !== today);
    target.updatedAt = new Date().toISOString();
    saveState();
    renderLongTasks();
  }, 4000);
}

function completeLongTask(id) {
  const task = findTask(id);
  if (!task || !isLongTask(task) || task.completedAt) return;

  const completedAt = new Date().toISOString();
  task.completedAt = completedAt;
  task.updatedAt = completedAt;
  saveState();
  renderLongTasks();
  triggerHappy();
  setBubble('这一程走完啦，辛苦你了。');

  showToast('长期计划已完成', '撤销', () => {
    const target = findTask(id);
    if (!target) return;
    target.completedAt = null;
    target.updatedAt = new Date().toISOString();
    saveState();
    renderLongTasks();
  }, 5000);
}

function restoreLongTask(id) {
  const task = findTask(id);
  if (!task || !isLongTask(task)) return;
  task.completedAt = null;
  task.updatedAt = new Date().toISOString();
  saveState();
  renderLongTasks();
  showToast('已恢复到最近待办');
}

function deleteLongTask(id) {
  const index = state.tasks.findIndex((task) => task.id === id);
  if (index < 0) return;

  const removed = state.tasks.splice(index, 1)[0];
  if (ui.longEditingId === id) ui.longEditingId = null;
  saveState();
  renderLongTasks();

  showToast('已删除 1 条长期计划', '撤销', () => {
    state.tasks.splice(Math.min(index, state.tasks.length), 0, removed);
    saveState();
    renderLongTasks();
  }, 5000);
}

function startLongEdit(id) {
  if (!findTask(id)) return;
  closeLongAddForm();
  ui.longEditingId = id;
  renderLongTasks();
}

function cancelLongEdit() {
  ui.longEditingId = null;
  renderLongTasks();
}

function saveLongEdit(id) {
  const task = findTask(id);
  if (!task || !isLongTask(task)) return;
  const input = document.getElementById(`long-edit-title-${id}`);
  const dateInput = document.getElementById(`long-edit-date-${id}`);
  const title = input ? input.value.trim() : task.title;

  if (!title) {
    showToast('标题不能为空');
    if (input) input.focus();
    return;
  }

  task.title = title.slice(0, 120);
  task.due = dateInput && dateInput.value ? dateInput.value : null;
  task.updatedAt = new Date().toISOString();
  ui.longEditingId = null;
  saveState();
  renderLongTasks();
  showToast('已保存');
}

function handleLongAction(event) {
  const actionEl = event.target.closest('[data-action]');
  if (!actionEl) return;
  const row = actionEl.closest('.long-item');
  if (!row) return;

  const id = row.dataset.id;
  const action = actionEl.dataset.action;

  if (action === 'checkin') checkInLongTask(id);
  else if (action === 'complete') completeLongTask(id);
  else if (action === 'delete') deleteLongTask(id);
  else if (action === 'edit') startLongEdit(id);
  else if (action === 'save-edit') saveLongEdit(id);
  else if (action === 'cancel-edit') cancelLongEdit();
  else if (action === 'restore') restoreLongTask(id);
}

function bindLongEvents() {
  if (!dom.longList || !dom.longAddForm) return;

  dom.longAddToggle.addEventListener('click', () => {
    const open = dom.longAddForm.hidden;
    dom.longAddForm.hidden = !open;
    dom.longAddToggle.textContent = open ? '收起' : '添加';
    if (open) dom.longInput.focus();
  });

  dom.longAddForm.addEventListener('submit', (event) => {
    event.preventDefault();
    addLongTask();
  });

  dom.longCancel.addEventListener('click', closeLongAddForm);

  dom.longList.addEventListener('click', handleLongAction);
  dom.longCompletedList.addEventListener('click', handleLongAction);

  dom.longList.addEventListener('keydown', (event) => {
    const row = event.target.closest('.long-item');
    if (!row) return;
    if (event.key === 'Enter' && event.target.classList.contains('edit-input')) {
      event.preventDefault();
      saveLongEdit(row.dataset.id);
    } else if (event.key === 'Escape') {
      cancelLongEdit();
    }
  });

  dom.longExpand.addEventListener('click', () => {
    ui.longExpanded = !ui.longExpanded;
    renderLongTasks();
  });

  dom.longCompletedToggle.addEventListener('click', () => {
    ui.longCompletedOpen = !ui.longCompletedOpen;
    renderLongTasks();
  });
}

/* ========================================================================
 * 跨天处理
 * ===================================================================== */
function applyCarryOver() {
  const today = todayLogicalKey();
  let changed = false;

  state.tasks.forEach((task) => {
    if (!isLongTask(task) && !task.completedAt && !task.carriedOver && logicalDateKey(task.createdAt) < today) {
      task.carriedOver = true;
      task.updatedAt = new Date().toISOString();
      changed = true;
    }
  });

  if (changed) saveState();
  return changed;
}

function handleDayChange() {
  const today = todayLogicalKey();
  if (state.lastLogicalDate === today) return;
  state.lastLogicalDate = today;
  applyCarryOver();
  renderAll();
  renderGreeting();
}

/* ========================================================================
 * 今日页事件
 * ===================================================================== */
function bindTaskList(container) {
  if (!container) return;

  container.addEventListener('click', (event) => {
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl || !container.contains(actionEl)) return;
    const row = actionEl.closest('.task');
    if (!row) return;

    const id = row.dataset.id;
    const action = actionEl.dataset.action;

    if (action === 'toggle') toggleComplete(id, row);
    else if (action === 'star') toggleStar(id);
    else if (action === 'delete') deleteTask(id);
    else if (action === 'edit') startEdit(id);
    else if (action === 'save-edit') saveEdit(id);
    else if (action === 'cancel-edit') cancelEdit();
  });

  container.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.classList.contains('task-main')) {
      event.preventDefault();
      const row = event.target.closest('.task');
      if (row) startEdit(row.dataset.id);
    }
    if (event.key === 'Enter' && event.target.classList.contains('edit-input')) {
      event.preventDefault();
      const row = event.target.closest('.task-editing');
      if (row) saveEdit(row.dataset.id);
    }
    if (event.key === 'Escape' && event.target.classList.contains('edit-input')) {
      event.preventDefault();
      cancelEdit();
    }
  });
}

function bindCompanionEyeTracking() {
  if (!window.matchMedia || !window.matchMedia('(hover: hover)').matches) return;

  dom.companion.addEventListener('pointermove', (event) => {
    const rect = dom.companion.getBoundingClientRect();
    const dx = ((event.clientX - (rect.left + rect.width / 2)) / (rect.width / 2)) * 2;
    const dy = ((event.clientY - (rect.top + rect.height / 2)) / (rect.height / 2)) * 2;
    dom.companion.style.setProperty('--eye-x', `${Math.max(-2, Math.min(2, dx)).toFixed(2)}px`);
    dom.companion.style.setProperty('--eye-y', `${Math.max(-2, Math.min(2, dy)).toFixed(2)}px`);
  });

  dom.companion.addEventListener('pointerleave', () => {
    dom.companion.style.setProperty('--eye-x', '0px');
    dom.companion.style.setProperty('--eye-y', '0px');
  });
}

function startBlinking() {
  const loop = () => {
    const delay = 4000 + Math.random() * 2000;
    setTimeout(() => {
      const expression = dom.companion ? dom.companion.dataset.expression : 'calm';
      if (expression !== 'sleepy' && expression !== 'happy') {
        dom.companion.classList.add('is-blinking');
        setTimeout(() => dom.companion.classList.remove('is-blinking'), 120);
      }
      loop();
    }, delay);
  };
  loop();
}

function bindTodayEvents() {
  dom.quickAdd.addEventListener('submit', (event) => {
    event.preventDefault();
    addTask();
  });

  dom.quickStar.addEventListener('click', () => {
    setQuickStar(!dom.quickStar.classList.contains('is-on'));
  });

  dom.quickDate.addEventListener('change', updateQuickDateHint);
  dom.quickDateClear.addEventListener('click', () => {
    dom.quickDate.value = '';
    updateQuickDateHint();
  });

  dom.bannerView.addEventListener('click', () => scrollToElement(dom.mustdoSection));
  dom.bannerClose.addEventListener('click', () => {
    state.settings.bannerDismissedDate = todayLogicalKey();
    saveState();
    renderBanner();
  });

  dom.completedToggle.addEventListener('click', () => {
    ui.completedOpen = !ui.completedOpen;
    renderToday();
  });

  bindTaskList(dom.mustdoList);
  bindTaskList(dom.taskList);
  bindTaskList(dom.completedList);

  dom.companion.addEventListener('click', onCompanionClick);
  dom.companion.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      onCompanionClick();
    }
  });

  bindCompanionEyeTracking();
  startBlinking();

  document.addEventListener('focusout', (event) => {
    if (!ui.editingId) return;
    const row = event.target.closest('.task-editing');
    if (!row) return;
    const next = event.relatedTarget;
    if (next && row.contains(next)) return;
    setTimeout(() => {
      const stillEditing = document.querySelector(`.task-editing[data-id="${ui.editingId}"]`);
      if (ui.editingId && stillEditing) saveEdit(ui.editingId);
    }, 140);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      saveState();
      return;
    }
    handleDayChange();
  });
}

/* ========================================================================
 * 历史页
 * ===================================================================== */
function completedByDateMap() {
  const map = new Map();
  completedTasks().forEach((task) => {
    const key = logicalDateKey(task.completedAt);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(task);
  });
  map.forEach((list) => {
    list.sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));
  });
  return map;
}

function computeStreak(map) {
  let key = todayLogicalKey();
  if (!map.has(key)) key = addDaysToKey(key, -1);
  let streak = 0;
  while (map.has(key)) {
    streak += 1;
    key = addDaysToKey(key, -1);
    if (streak > 3650) break;
  }
  return streak;
}

function computeWeekCount(map) {
  const today = todayLogicalKey();
  const day = parseDateKey(today).getDay();
  const offset = (day + 6) % 7;
  let count = 0;
  for (let i = 0; i <= offset; i += 1) {
    const key = addDaysToKey(today, -i);
    count += (map.get(key) || []).length;
  }
  return count;
}

function heatLevel(count) {
  if (count >= 4) return 'lv-3';
  if (count >= 2) return 'lv-2';
  if (count >= 1) return 'lv-1';
  return 'lv-0';
}

function renderHistory() {
  const map = completedByDateMap();
  const total = completedTasks().length;

  dom.statsGrid.innerHTML = `
    <div class="stat-card">
      <p class="stat-value">${computeStreak(map)}<small>天</small></p>
      <p class="stat-label">连续完成</p>
    </div>
    <div class="stat-card">
      <p class="stat-value">${computeWeekCount(map)}<small>件</small></p>
      <p class="stat-label">本周完成</p>
    </div>
    <div class="stat-card">
      <p class="stat-value">${total}<small>件</small></p>
      <p class="stat-label">累计完成</p>
    </div>`;

  renderHeatmap(map);
  renderTimeline(map);
}

function renderHeatmap(map) {
  const today = todayLogicalKey();
  const weekday = parseDateKey(today).getDay();
  const mondayOffset = (weekday + 6) % 7;
  const thisMonday = addDaysToKey(today, -mondayOffset);
  const start = addDaysToKey(thisMonday, -77);

  const cells = [];
  for (let i = 0; i < 84; i += 1) {
    const key = addDaysToKey(start, i);
    const future = key > today;
    const count = (map.get(key) || []).length;
    const selected = ui.historyDate === key;
    const classes = ['heatmap-cell', heatLevel(count)];
    if (future) classes.push('is-future');
    if (selected) classes.push('is-selected');
    cells.push(
      `<button type="button" class="${classes.join(' ')}" data-date="${key}"
               ${future ? 'disabled' : ''} aria-label="${formatMonthDay(key)}，完成 ${count} 件"
               title="${formatMonthDay(key)} · ${weekdayCN(key)} · 完成 ${count} 件"></button>`
    );
  }

  dom.heatmap.innerHTML = cells.join('');

  if (ui.historyDate) {
    updateHeatmapReadout(ui.historyDate);
  } else {
    dom.heatmapReadout.textContent = '悬停或点击查看某一天';
  }
}

function updateHeatmapReadout(dateKey) {
  if (!dateKey) {
    dom.heatmapReadout.textContent = '悬停或点击查看某一天';
    return;
  }
  const map = completedByDateMap();
  const count = (map.get(dateKey) || []).length;
  dom.heatmapReadout.textContent = `${formatMonthDay(dateKey)} · ${weekdayCN(dateKey)} · 完成 ${count} 件`;
}

function renderTimeline(map) {
  const filter = ui.historyDate;
  let keys = [...map.keys()].sort().reverse();
  if (filter) keys = keys.filter((key) => key === filter);

  dom.clearHistoryFilter.hidden = !filter;

  if (!keys.length) {
    dom.timeline.innerHTML = `<p class="timeline-empty">${filter ? '这天没有完成记录，换一天看看吧。' : '还没有完成记录，从今天的第一件小事开始吧。'}</p>`;
    return;
  }

  dom.timeline.innerHTML = keys.map((key) => {
    const list = map.get(key) || [];
    const items = list.map((task) => {
      const time = new Date(task.completedAt);
      return `
        <div class="timeline-item${task.starred ? ' is-starred' : ''}">
          <span class="timeline-item-title">${escapeHtml(task.title)}</span>
          <span class="timeline-time">${pad2(time.getHours())}:${pad2(time.getMinutes())}</span>
        </div>`;
    }).join('');

    return `
      <div class="timeline-group">
        <div class="timeline-date">
          <span>${formatMonthDay(key)} · ${weekdayCN(key)}</span>
          <span class="timeline-count">完成 ${list.length} 件</span>
        </div>
        ${items}
      </div>`;
  }).join('');
}

function bindHistoryEvents() {
  dom.heatmap.addEventListener('click', (event) => {
    const cell = event.target.closest('.heatmap-cell');
    if (!cell || cell.disabled) return;
    const date = cell.dataset.date;
    ui.historyDate = ui.historyDate === date ? null : date;
    renderHistory();
  });

  dom.heatmap.addEventListener('mouseover', (event) => {
    const cell = event.target.closest('.heatmap-cell');
    if (!cell || cell.disabled) return;
    updateHeatmapReadout(cell.dataset.date);
  });

  dom.heatmap.addEventListener('mouseleave', () => {
    if (ui.historyDate) updateHeatmapReadout(ui.historyDate);
    else dom.heatmapReadout.textContent = '悬停或点击查看某一天';
  });

  dom.clearHistoryFilter.addEventListener('click', () => {
    ui.historyDate = null;
    renderHistory();
  });
}

/* ========================================================================
 * 设置页
 * ===================================================================== */
function getNotificationPermission() {
  try {
    if (!('Notification' in window)) return 'unsupported';
    return Notification.permission || 'default';
  } catch (err) {
    return 'unsupported';
  }
}

function renderSettings() {
  const permission = getNotificationPermission();
  const supported = permission !== 'unsupported';
  const wantNotify = Boolean(state.settings.notifications);

  dom.notifyToggle.checked = wantNotify && permission === 'granted';
  dom.notifyToggle.disabled = !supported;
  if (!supported) {
    dom.notifyDesc.textContent = '当前浏览器不支持系统通知，打开页面时的今日提醒仍然可用。';
  } else if (permission === 'denied') {
    dom.notifyDesc.textContent = '通知权限被浏览器拒绝，请在浏览器设置中允许通知后再开启。打开页面时的今日提醒仍然可用。';
  } else if (permission === 'granted') {
    dom.notifyDesc.textContent = '浏览器通知仅在页面打开时可靠；部分手机浏览器可能限制通知，顶部提醒始终可用。';
  } else if (wantNotify) {
    dom.notifyDesc.textContent = '已保存开启偏好，但还没有通知权限；点一下开关重新授权即可。';
  } else {
    dom.notifyDesc.textContent = '开启后会请求通知权限；浏览器通知仅在页面打开时可靠，顶部提醒始终可用。';
  }

  dom.reminderTime.value = state.settings.reminderTime;

  if (!dom.dayStart.options.length) {
    let options = '';
    for (let hour = 0; hour < 7; hour += 1) {
      options += `<option value="${hour}">${pad2(hour)}:00</option>`;
    }
    dom.dayStart.innerHTML = options;
  }
  dom.dayStart.value = String(state.settings.dayStartHour);

  const daysSinceBackup = state.settings.lastBackupAt
    ? (Date.now() - new Date(state.settings.lastBackupAt).getTime()) / DAY_MS
    : Infinity;
  dom.backupTip.hidden = !(state.tasks.length > 20 && daysSinceBackup > 7);
  dom.lastBackupText.textContent = state.settings.lastBackupAt
    ? formatShortDate(state.settings.lastBackupAt)
    : '还没有备份过';
}

function handleNotificationPermission(permission) {
  if (permission === 'granted') {
    state.settings.notifications = true;
    saveState();
    scheduleReminder();
    showToast('提醒已开启');
  } else {
    state.settings.notifications = false;
    dom.notifyToggle.checked = false;
    saveState();
    showToast('没有拿到通知权限，可以稍后在浏览器设置里开启');
  }
}

function requestNotificationPermission() {
  if (getNotificationPermission() === 'unsupported') {
    dom.notifyToggle.checked = false;
    showToast('当前浏览器不支持系统通知');
    return;
  }

  let settled = false;
  const handle = (permission) => {
    if (settled) return;
    settled = true;
    handleNotificationPermission(permission);
  };

  try {
    const result = Notification.requestPermission(handle);
    if (result && typeof result.then === 'function') {
      result.then(handle).catch(() => handle('denied'));
    }
  } catch (err) {
    handle('denied');
  }
}

function onNotifyToggle() {
  const permission = getNotificationPermission();
  if (permission === 'unsupported') {
    dom.notifyToggle.checked = false;
    showToast('当前浏览器不支持系统通知');
    return;
  }

  if (dom.notifyToggle.checked) {
    if (permission === 'granted') {
      state.settings.notifications = true;
      saveState();
      scheduleReminder();
      showToast('提醒已开启');
      return;
    }
    requestNotificationPermission();
  } else {
    state.settings.notifications = false;
    saveState();
    if (ui.reminderTimer) {
      clearTimeout(ui.reminderTimer);
      ui.reminderTimer = null;
    }
    showToast('提醒已关闭');
  }
}

function legacyCopyText(text) {
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.left = '-9999px';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch (err) {
    return false;
  }
}

function copyInstallLink() {
  const url = window.location.href;
  const success = () => showToast('安装链接已复制，发给朋友吧');
  const failure = () => showToast('复制失败，请手动复制地址栏链接');

  if (navigator.clipboard && window.isSecureContext) {
    navigator.clipboard.writeText(url).then(success).catch(() => {
      if (legacyCopyText(url)) success();
      else failure();
    });
  } else if (legacyCopyText(url)) {
    success();
  } else {
    failure();
  }
}

function onReminderTimeChange(showMessage) {
  const value = normalizeReminderTime(dom.reminderTime.value);
  if (!value) {
    if (showMessage) showToast('时间格式应为 HH:mm');
    return;
  }
  if (showMessage) dom.reminderTime.value = value;
  if (state.settings.reminderTime === value) return;

  state.settings.reminderTime = value;
  saveState();
  scheduleReminder();
  if (showMessage) showToast(`提醒时间已设为 ${value}`);
}

function onDayStartChange() {
  const hour = Number(dom.dayStart.value);
  if (!Number.isInteger(hour) || hour < 0 || hour > 6) return;
  if (state.settings.dayStartHour === hour) return;

  state.settings.dayStartHour = hour;
  saveState();
  applyCarryOver();
  renderAll();
  showToast(`一天从 ${pad2(hour)}:00 开始`);
}

function onStorageSync(event) {
  if (event.key !== STORAGE_KEY || !event.newValue) return;
  try {
    const next = normalizeState(JSON.parse(event.newValue));
    next.lastLogicalDate = todayLogicalKey();
    state = next;
    ui.editingId = null;
    renderAll();
    renderGreeting();
    scheduleReminder();
  } catch (err) {
    console.warn('同步其他窗口的设置失败。', err);
  }
}

function bindSettingsEvents() {
  dom.notifyToggle.addEventListener('change', onNotifyToggle);

  dom.reminderTime.addEventListener('input', () => onReminderTimeChange(false));
  dom.reminderTime.addEventListener('change', () => onReminderTimeChange(true));

  dom.dayStart.addEventListener('change', onDayStartChange);
  dom.dayStart.addEventListener('input', onDayStartChange);

  dom.exportBtn.addEventListener('click', exportBackup);
  dom.importBtn.addEventListener('click', () => dom.importFile.click());
  dom.importFile.addEventListener('change', () => {
    const file = dom.importFile.files && dom.importFile.files[0];
    handleImportFile(file);
    dom.importFile.value = '';
  });
  dom.clearBtn.addEventListener('click', confirmClearData);
  if (dom.copyLinkBtn) {
    dom.copyLinkBtn.addEventListener('click', copyInstallLink);
  }
}

/* ========================================================================
 * 导出与导入
 * ===================================================================== */
function exportBackup() {
  const data = {
    version: 1,
    exportedAt: new Date().toISOString(),
    settings: {
      dayStartHour: state.settings.dayStartHour,
      notifications: state.settings.notifications,
      reminderTime: state.settings.reminderTime
    },
    tasks: state.tasks
  };

  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `daily-checkin-backup-${dateKeyLocal(new Date()).replace(/-/g, '')}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);

  state.settings.lastBackupAt = new Date().toISOString();
  saveState();
  renderSettings();
  showToast('备份已导出');
}

function handleImportFile(file) {
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.tasks)) {
        throw new Error('invalid backup');
      }

      const valid = [];
      let skipped = 0;
      parsed.tasks.forEach((raw) => {
        const task = normalizeTask(raw);
        if (task) valid.push(task);
        else skipped += 1;
      });

      const message = `共读取 ${valid.length} 条任务${skipped ? `，跳过 ${skipped} 条无效数据` : ''}。\n请选择导入方式。`;
      openModal({
        title: '导入备份',
        message,
        buttons: [
          { label: '取消' },
          { label: '合并导入', onClick: () => mergeImport(valid) },
          {
            label: '覆盖当前数据',
            primary: true,
            onClick: () => overwriteImport(valid, parsed.settings)
          }
        ]
      });
    } catch (err) {
      showToast('文件格式不正确');
    }
  };
  reader.onerror = () => showToast('读取文件失败');
  reader.readAsText(file);
}

function mergeImport(tasks) {
  const byId = new Map(state.tasks.map((task) => [task.id, task]));
  let added = 0;
  tasks.forEach((task) => {
    const existing = byId.get(task.id);
    if (!existing) {
      byId.set(task.id, task);
      added += 1;
    } else if (new Date(task.updatedAt) > new Date(existing.updatedAt)) {
      byId.set(task.id, task);
    }
  });
  state.tasks = [...byId.values()];
  saveState();
  applyCarryOver();
  renderAll();
  showToast(`已合并导入，新增 ${added} 条任务`);
}

function overwriteImport(tasks, importedSettings) {
  state.tasks = tasks;

  if (importedSettings && typeof importedSettings === 'object') {
    const hour = Number(importedSettings.dayStartHour);
    if (Number.isInteger(hour) && hour >= 0 && hour <= 6) {
      state.settings.dayStartHour = hour;
    }
    const importedTime = normalizeReminderTime(importedSettings.reminderTime);
    if (importedTime) {
      state.settings.reminderTime = importedTime;
    }
    if (typeof importedSettings.notifications === 'boolean') {
      state.settings.notifications = importedSettings.notifications;
    }
  }

  saveState();
  applyCarryOver();
  renderAll();
  showToast(`已覆盖导入 ${tasks.length} 条任务`);
}

function confirmClearData() {
  openModal({
    title: '清除全部数据',
    message: '所有任务、完成记录和设置都会被清空，且无法恢复。\n建议先导出一次备份。',
    buttons: [
      { label: '取消' },
      {
        label: '确认清除',
        danger: true,
        onClick: () => {
          state = createDefaultState();
          state.lastLogicalDate = todayLogicalKey();
          saveState();
          try {
            localStorage.removeItem(BACKUP_KEY);
          } catch (err) {
            /* 存储不可用时忽略 */
          }
          ui.editingId = null;
          ui.historyDate = null;
          renderAll();
          renderGreeting();
          showToast('数据已清空');
        }
      }
    ]
  });
}

/* ========================================================================
 * 系统通知提醒
 * ===================================================================== */
function fireReminder() {
  if (!state.settings.notifications) return;
  if (getNotificationPermission() !== 'granted') return;

  const pending = starredTasks().length;
  if (!pending) return;

  const today = todayLogicalKey();
  if (state.settings.lastNotifiedDate === today) return;

  try {
    new Notification('今天也要好好的', {
      body: `今天还有 ${pending} 件必做没完成，团子在等你`,
      icon: './icons/icon-192.png',
      badge: './icons/icon-192.png'
    });
    state.settings.lastNotifiedDate = today;
    saveState();
    setBubble(`今天还有 ${pending} 件必做没完成，团子在等你`);
  } catch (err) {
    console.warn('发送通知失败', err);
  }
}

function scheduleReminder() {
  if (ui.reminderTimer) {
    clearTimeout(ui.reminderTimer);
    ui.reminderTimer = null;
  }
  if (!state.settings.notifications) return;
  if (!('Notification' in window)) return;

  const [hour, minute] = state.settings.reminderTime.split(':').map(Number);
  const now = new Date();
  const target = new Date(now);
  target.setHours(hour || 0, minute || 0, 0, 0);
  if (target.getTime() <= now.getTime()) {
    target.setDate(target.getDate() + 1);
  }

  const delay = Math.min(target.getTime() - now.getTime(), 2147483647);
  ui.reminderTimer = setTimeout(() => {
    fireReminder();
    scheduleReminder();
  }, delay);
}

/* ========================================================================
 * 导航与初始化
 * ===================================================================== */
function bindNavEvents() {
  document.querySelectorAll('.nav-btn, .bottom-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const page = btn.dataset.page;
      if (!page) return;
      ui.page = page;
      ui.editingId = null;
      if (page !== 'history') ui.historyDate = null;
      renderPage();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });
}

function applyCompatibilityClasses() {
  try {
    const probe = document.createElement('div');
    probe.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;position:absolute;visibility:hidden;';
    probe.appendChild(document.createElement('div'));
    probe.appendChild(document.createElement('div'));
    document.body.appendChild(probe);
    const supported = probe.scrollHeight === 1;
    probe.remove();
    if (!supported) document.body.classList.add('no-flex-gap');
  } catch (err) {
    /* 检测失败时保持默认样式 */
  }
}

function registerServiceWorker() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((err) => {
      console.warn('Service Worker 注册失败，页面仍可正常使用。', err);
    });
  });
}

function init() {
  state = loadState();
  state.lastLogicalDate = todayLogicalKey();

  applyCompatibilityClasses();
  applyCarryOver();
  injectCompanion();

  bindNavEvents();
  bindTodayEvents();
  bindLongEvents();
  bindHistoryEvents();
  bindSettingsEvents();
  window.addEventListener('storage', onStorageSync);
  window.addEventListener('pagehide', saveState);

  renderAll();
  renderGreeting();
  scheduleReminder();
  registerServiceWorker();

  setInterval(() => {
    handleDayChange();
    if (!ui.companionTimer) refreshCompanionExpression();
    const info = greetingInfo();
    if (dom.greetingLabel.textContent !== info.label) {
      dom.greetingLabel.textContent = info.label;
    }
  }, 60000);
}

document.addEventListener('DOMContentLoaded', init);
