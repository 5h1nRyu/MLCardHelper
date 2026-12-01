function mlchReadOfficial(url) {
  return new Promise((resolve, reject) => {
    let request;
    const fail = () => {
      clearTimeout(timer);
      reject(new Error("读取 M.LEAGUE 官网失败"));
    };
    // Chromium can ignore the request timeout when anonymous mode uses fetch.
    const timer = setTimeout(() => {
      fail();
      request?.abort();
    }, 10000);
    try {
      request = GM_xmlhttpRequest({
        method: "GET",
        url,
        anonymous: true,
        nocache: true,
        redirect: "error",
        responseType: "json",
        onerror: fail,
        onabort: fail,
        onload(response) {
          clearTimeout(timer);
          if (response.status !== 200 || (response.finalUrl && response.finalUrl !== url)) {
            reject(new Error("M.LEAGUE 官网返回异常"));
            return;
          }
          resolve(response.response);
        }
      });
    } catch {
      fail();
    }
  });
}

function mlchStartUserscript() {
  if (document.documentElement.hasAttribute("data-mlch-helper")) return;
  GM_addStyle(mlchStyles);
  mlchStartCardHelper(unsafeWindow, () => getMatchData(mlchReadOfficial), mlchVersion);
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", mlchStartUserscript, { once: true });
} else {
  mlchStartUserscript();
}
