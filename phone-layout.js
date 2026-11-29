(() => {
  let observedBody;
  const observer = new MutationObserver(placePhoneRoots);

  function placePhoneRoots() {
    const body = document.body;
    if (!body) return;
    if (observedBody !== body) {
      observedBody = body;
      observer.disconnect();
      observer.observe(body, { childList: true });
    }

    const roots = Array.from(body.children).filter(element =>
      element.id === "__nuxt" || element.id === "teleports");
    if (!roots.length) return;

    let phone = document.getElementById("mlch-phone");
    if (!phone) {
      phone = document.createElement("div");
      phone.id = "mlch-phone";
      roots[0].before(phone);
    }
    phone.append(...roots);
  }

  observer.observe(document, { childList: true, subtree: true });
  placePhoneRoots();
})();
