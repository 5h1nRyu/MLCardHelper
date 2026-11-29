document.addEventListener("mlch-request-match-data", async () => {
  const data = await chrome.runtime.sendMessage({ type: "mlch-match-data" }).catch(() => null);
  document.dispatchEvent(new CustomEvent("mlch-match-data", { detail: JSON.stringify(data ?? null) }));
});
