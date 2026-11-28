import { getMatchData } from "./official.mjs";

const origin = "https://m-league.orical.jp";
const mobileTabs = new Set();
const changing = new Set();

function isOrical(url) {
  return typeof url === "string" && (url === origin || url.startsWith(origin + "/"));
}

function send(tabId, method, parameters) {
  return chrome.debugger.sendCommand({ tabId }, method, parameters);
}

async function mobileOn(tabId, url) {
  const [fullVersion] = navigator.userAgent.match(/(?<=Chrome\/)\d+(\.\d+){3}/) || ["145.0.0.0"];
  const major = fullVersion.split(".")[0];
  await chrome.debugger.attach({ tabId }, "1.3");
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
    mobileTabs.add(tabId);
    await chrome.action.setBadgeText({ tabId, text: "ON" });
    if (url) await chrome.tabs.update(tabId, { url });
    else await chrome.tabs.reload(tabId);
  } catch (error) {
    await chrome.debugger.detach({ tabId }).catch(() => {});
    throw error;
  }
}

chrome.action.onClicked.addListener(async tab => {
  if (!tab.id || changing.has(tab.id)) return;
  changing.add(tab.id);
  try {
    if (mobileTabs.has(tab.id)) {
      await chrome.debugger.detach({ tabId: tab.id });
      await chrome.tabs.reload(tab.id);
    } else if (isOrical(tab.url)) {
      await mobileOn(tab.id);
    } else {
      const opened = await chrome.tabs.create({ url: "about:blank" });
      try {
        await mobileOn(opened.id, origin + "/mvp/mleague");
      } catch (error) {
        await chrome.tabs.update(opened.id, { url: origin + "/mvp/mleague" });
        throw error;
      }
    }
  } catch (error) {
    console.error("MLCardHelper �ֻ�ģʽ����ʧ��", error);
    await chrome.action.setBadgeText({ tabId: tab.id, text: "!" }).catch(() => {});
  } finally {
    changing.delete(tab.id);
  }
});

chrome.tabs.onUpdated.addListener((tabId, change) => {
  if (mobileTabs.has(tabId) && change.url && change.url !== "about:blank" && !isOrical(change.url)) {
    chrome.debugger.detach({ tabId }).catch(() => {});
  }
});

chrome.debugger.onDetach.addListener(({ tabId }) => {
  if (!mobileTabs.delete(tabId)) return;
  chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "mlch-match-data" || sender.frameId !== 0 || !isOrical(sender.url)) return false;
  getMatchData().then(reply, () => reply(null));
  return true;
});
