import { getMatchData } from "./official.mjs";

const origin = "https://m-league.orical.jp";
const predictionUrl = origin + "/mvp/mleague";

function isOrical(url) {
  return typeof url === "string" && (url === origin || url.startsWith(origin + "/"));
}

chrome.action.onClicked.addListener(tab => {
  if (isOrical(tab.url)) return;
  return chrome.tabs.create({ url: predictionUrl }).catch(error => {
    console.error("MLCardHelper 打开预测页失败", error);
  });
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.type !== "mlch-match-data" || sender.frameId !== 0 || !isOrical(sender.url)) return false;
  getMatchData().then(reply, () => reply(null));
  return true;
});
