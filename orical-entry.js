(() => {
  let version;
  document.addEventListener("mlch-version", event => { version = event.detail; }, { once: true });
  document.dispatchEvent(new Event("mlch-request-version"));
  mlchStartCardHelper(window, undefined, version);
})();
