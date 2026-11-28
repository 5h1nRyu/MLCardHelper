import { getMatchData } from "./official.mjs";

const origin = "https://m-league.orical.jp";
const mobileTabs = new Set();
const waitingForReload = new Set();
const tabJobs = new Map();

function isOrical(url) {
  return typeof url === "string" && (url === origin || url.startsWith(origin + "/"));
}

function send(tabId, method, parameters) {
  return chrome.debugger.sendCommand({ tabId }, method, parameters);
}

function runForTab(tabId, operation) {
  const previous = tabJobs.get(tabId) ?? Promise.resolve();
  const job = previous.then(operation).catch(async error => {
    console.error("MLCardHelper 手机模式切换失败", error);
    await chrome.action.setBadgeText({ tabId, text: "!" }).catch(() => {});
  });
  tabJobs.set(tabId, job);
  void job.then(() => {
    if (tabJobs.get(tabId) === job) tabJobs.delete(tabId);
  });
  return job;
}

function getTab(tabId) {
  return chrome.tabs.get(tabId).catch(() => null);
}

async function mobileOn(tabId) {
  const [fullVersion] = navigator.userAgent.match(/(?<=Chrome\/)\d+(\.\d+){3}/) || ["145.0.0.0"];
  const major = fullVersion.split(".")[0];
  await chrome.debugger.attach({ tabId }, "1.3");
  mobileTabs.add(tabId);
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
      width: 390,
      height: 844,
      screenWidth: 390,
      screenHeight: 844,
      deviceScaleFactor: 3,
      mobile: true,
      screenOrientation: { type: "portraitPrimary", angle: 0 }
    });
    await send(tabId, "Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    const current = await getTab(tabId);
    if (!isOrical(current?.url)) {
      await mobileOff(tabId);
      return;
    }
    await chrome.action.setBadgeText({ tabId, text: "ON" });
    if (current.status === "complete" && !current.pendingUrl) {
      await chrome.tabs.reload(tabId);
    } else if (mobileTabs.has(tabId)) {
      waitingForReload.add(tabId);
    }
  } catch (error) {
    await mobileOff(tabId);
    throw error;
  }
}

async function mobileOff(tabId) {
  waitingForReload.delete(tabId);
  if (!mobileTabs.delete(tabId)) return;
  await chrome.debugger.detach({ tabId }).catch(() => {});
  await chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
}

function syncMobileMode(tabId) {
  return runForTab(tabId, async () => {
    const tab = await getTab(tabId);
    if (!isOrical(tab?.url)) {
      await mobileOff(tabId);
    } else if (tab.status === "complete" && !tab.pendingUrl) {
      if (!mobileTabs.has(tabId)) await mobileOn(tabId);
      else if (waitingForReload.delete(tabId)) await chrome.tabs.reload(tabId);
    }
  });
}

chrome.action.onClicked.addListener(tab => {
  if (isOrical(tab.url)) {
    if (tab.id !== undefined && !mobileTabs.has(tab.id)) return syncMobileMode(tab.id);
    return;
  }
  return chrome.tabs.create({ url: origin + "/mvp/mleague" }).catch(error => {
    console.error("MLCardHelper 打开预测页失败", error);
  });
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if (change.status === "complete" && isOrical(tab.url) &&
    (!mobileTabs.has(tabId) || waitingForReload.has(tabId) || tabJobs.has(tabId))) {
    return syncMobileMode(tabId);
  }
  if (mobileTabs.has(tabId) && !isOrical(tab.url) && (change.url || change.status === "complete")) {
    return syncMobileMode(tabId);
  }
});

async function enableOpenOricalTabs() {
  try {
    const tabs = await chrome.tabs.query({ url: origin + "/*", status: "complete" });
    await Promise.all(tabs.filter(tab => tab.id !== undefined).map(tab => syncMobileMode(tab.id)));
  } catch (error) {
    console.error("MLCardHelper 检查已打开的 ORICAL 页面失败", error);
  }
}

chrome.runtime.onInstalled.addListener(enableOpenOricalTabs);
chrome.runtime.onStartup.addListener(enableOpenOricalTabs);

chrome.debugger.onDetach.addListener(({ tabId }) => {
  waitingForReload.delete(tabId);
  if (!mobileTabs.delete(tabId)) return;
  return chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "mlch-match-data" || sender.frameId !== 0 || !isOrical(sender.url)) return false;
  getMatchData().then(reply, () => reply(null));
  return true;
});
