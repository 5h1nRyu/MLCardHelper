const mobileAtLoad = /\bAndroid\b.*\bMobile\b/.test(navigator.userAgent);

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message?.type === "mlch-mobile-at-load") reply(mobileAtLoad);
});

document.addEventListener("mlch-request-match-data", async () => {
  const data = await chrome.runtime.sendMessage({ type: "mlch-match-data" }).catch(() => null);
  document.dispatchEvent(new CustomEvent("mlch-match-data", { detail: JSON.stringify(data ?? null) }));
});
