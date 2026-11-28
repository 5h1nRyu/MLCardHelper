import { getMatchData } from "./official.mjs";

const origin = "https://m-league.orical.jp";
let session;
let revision = 0;
let queue = Promise.resolve();

function isOrical(url) {
  return typeof url === "string" && (url === origin || url.startsWith(origin + "/"));
}

function send(tabId, method, parameters) {
  return chrome.debugger.sendCommand({ tabId }, method, parameters);
}

async function foregroundTab() {
  const window = await chrome.windows.getLastFocused().catch(() => null);
  if (!window?.focused || window.id === undefined) return null;
  const [tab] = await chrome.tabs.query({ windowId: window.id, active: true });
  return tab?.id !== undefined && isOrical(tab.url) ? tab : null;
}

async function mobileOn(tabId) {
  const [fullVersion] = navigator.userAgent.match(/(?<=Chrome\/)\d+(\.\d+){3}/) || ["145.0.0.0"];
  const major = fullVersion.split(".")[0];
  await chrome.debugger.attach({ tabId }, "1.3");
  session = { tabId, checkPage: true };
  try {
    await send(tabId, "Emulation.setUserAgentOverride", {
      userAgent: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/" +
        major + ".0.0.0 Mobile Safari/537.36",
      platform: "Linux armv8l",
      userAgentMetadata: {
        brands: [{ brand: "Chromium", version: major }, { brand: "Google Chrome", version: major }],
        fullVersionList: [{ brand: "Chromium", version: fullVersion }, { brand: "Google Chrome", version: fullVersion }],
        platform: "Android",
        platformVersion: "14.0.0",
        architecture: "",
        model: "Pixel 7",
        mobile: true
      }
    });
    await send(tabId, "Emulation.setDeviceMetricsOverride", {
      // Follow Chrome's content area, including changes to its infobar height.
      width: 0,
      height: 0,
      screenWidth: 390,
      screenHeight: 844,
      deviceScaleFactor: 3,
      mobile: true,
      screenOrientation: { type: "portraitPrimary", angle: 0 }
    });
    await send(tabId, "Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    await chrome.action.setBadgeText({ tabId, text: "ON" });
  } catch (error) {
    if (session?.tabId === tabId) await mobileOff();
    throw error;
  }
}

async function mobileOff() {
  const { tabId } = session;
  session = undefined;
  await chrome.debugger.detach({ tabId }).catch(() => {});
  await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
}

function syncMobileMode() {
  const requested = ++revision;
  queue = queue.then(async () => {
    if (requested !== revision) return;
    const tab = await foregroundTab();
    if (requested !== revision) return;
    if (session && session.tabId !== tab?.id) await mobileOff();
    if (!tab || requested !== revision) return;
    try {
      if (!session) {
        if (tab.status !== "complete" || tab.pendingUrl) return;
        await mobileOn(tab.id);
      }
      const current = await foregroundTab();
      if (current?.id !== tab.id) {
        if (session?.tabId === tab.id) await mobileOff();
        return;
      }
      if (!session?.checkPage || current.status !== "complete" || current.pendingUrl) return;
      const mobileAtLoad = await chrome.tabs.sendMessage(tab.id, { type: "mlch-mobile-at-load" }, { frameId: 0 })
        .catch(() => false);
      if (!session || requested !== revision) return;
      session.checkPage = false;
      if (mobileAtLoad !== true) await chrome.tabs.reload(tab.id);
    } catch (error) {
      console.error("MLCardHelper 手机模式启用失败", error);
      await chrome.action.setBadgeText({ tabId: tab.id, text: "!" }).catch(() => {});
    }
  }).catch(error => {
    console.error("MLCardHelper 检查当前标签页失败", error);
  });
  return queue;
}

chrome.action.onClicked.addListener(tab => {
  if (isOrical(tab.url)) {
    return syncMobileMode();
  }
  return chrome.tabs.create({ url: origin + "/mvp/mleague" }).catch(error => {
    console.error("MLCardHelper 打开预测页失败", error);
  });
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if ((change.url || change.status === "complete") &&
    (tabId === session?.tabId || tab.active && isOrical(tab.url))) {
    return syncMobileMode();
  }
});

chrome.tabs.onActivated.addListener(syncMobileMode);
chrome.tabs.onReplaced.addListener(syncMobileMode);
chrome.windows.onFocusChanged.addListener(syncMobileMode);
chrome.runtime.onInstalled.addListener(syncMobileMode);
chrome.runtime.onStartup.addListener(syncMobileMode);

chrome.debugger.onDetach.addListener(({ tabId }) => {
  if (session?.tabId !== tabId) return;
  session = undefined;
  return chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "mlch-match-data" || sender.frameId !== 0 || !isOrical(sender.url)) return false;
  getMatchData().then(reply, () => reply(null));
  return true;
});
