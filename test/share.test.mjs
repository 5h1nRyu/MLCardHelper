import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { test } from "node:test";
import { promisify } from "node:util";

const chrome = process.env.MLCH_CHROME;

test("sharing exports full-size card art in draft order and falls back to a thumbnail", { skip: !chrome }, async () => {
  const source = readFileSync(new URL("../orical.js", import.meta.url));
  const html = `<!doctype html><meta charset="utf-8"><div id="__nuxt"><img class="site-card"></div><script src="/orical.js"></script>
    <script>
    window.addEventListener("error", event => { document.body.dataset.error = event.message; });
    window.requestAnimationFrame = callback => setTimeout(callback, 0);
    const date = new Date().toISOString();
    const makeSlot = (rank, id, original, thumb) => ({
      gambleTarget: { target: "mleague_" + rank },
      cardUser: { id, card: { id, personId: id, frontimage: original, frontimageThumbnail: thumb } }
    });
    const first = makeSlot("1st", 1, "/original.svg", "/wrong.svg");
    const second = makeSlot("2nd", 2, "/missing.svg", "/fallback.svg");
    const third = makeSlot("3rd", 3, "/fallback.svg", "/wrong.svg");
    const ranks = ["1st", "2nd", "3rd", "4th"];
    const table = (type, selected) => {
      const slots = ranks.map(rank => selected.find(slot => slot.gambleTarget.target === "mleague_" + rank) ??
        { gambleTarget: { target: "mleague_" + rank } });
      return { component: {
        type: { name: "OMvpTabContentMleague" },
        props: { type, gamble: { id: type, date, status: "bet_open" }, value: slots, initialSlots: slots },
        setupState: { rarityBonusRatios: {}, calcTotalBonusValue: () => 1.5 },
        subTree: {}
      } };
    };
    const a = table("aTable", [first, second]);
    const b = table("bTable", [third]);
    const app = document.getElementById("__nuxt");
    app._vnode = { component: {
      type: { name: "MvpIndex" }, setupState: { aTableGamble: {}, partnerUser: { screenName: "fixture" } },
      appContext: { config: { globalProperties: {
        $Classes: {
          Person: { store: { queryById: id => ({ name: "选手" + id }) } },
          Partner: { store: { queryById: () => ({ currentSeasonId: 1 }) } },
          CardUser: { request: { getCardUsers: async () => [] } }
        }
      } } },
      subTree: { children: [b, a] }
    } };
    let saved;
    HTMLAnchorElement.prototype.click = function () { saved = [this.download, this.href]; };
    let copied;
    Object.defineProperty(navigator, "clipboard", { value: { async write([item]) {
      copied = await item.getType("image/png");
    } } });
    const check = (condition, message) => { if (!condition) throw new Error(message); };
    const waitFor = async (predicate, step) => {
      for (let i = 0; i < 150; i++) {
        const result = predicate();
        if (result) return result;
        await new Promise(resolve => setTimeout(resolve, 20));
      }
      const message = document.querySelector(".mlch-share-message")?.textContent;
      throw new Error("Timed out: " + step + " " + message);
    };
    (async () => {
      const japanDate = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Asia/Tokyo", year: "numeric", month: "2-digit", day: "2-digit"
      });
      const lineup = ranks.map((_, index) => ({ name: "选手" + (index + 1), playerRank: index + 1 }));
      sessionStorage.setItem("mlcardhelper:pending-share", String(Date.now() + 10000));
      mlchStartCardHelper(window, async () => ({
        date: japanDate.format(new Date(date)), tables: [{ lineup }, { lineup }]
      }));
      const toggle = await waitFor(() => document.querySelector(".mlch-reopen:not([hidden])"), "open");
      toggle.click();
      const image = await waitFor(() => document.querySelector(".mlch-share-preview"), "open");
      await waitFor(() => !image.hidden && image.naturalWidth > 0, "preview");
      check(image.naturalWidth === 1600 && image.naturalHeight === 1744, "PNG dimensions");
      const canvas = document.createElement("canvas");
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext("2d");
      const pixel = (x, y) => [...ctx.getImageData(x, y, 1, 1).data].join(",");
      ctx.drawImage(image, 0, 0);
      check(pixel(100, 280) === "0,160,50,255", "Original must be visible at the top");
      check(pixel(100, 740) === "0,160,50,255", "Original must be visible at the bottom");
      check(pixel(500, 490) === "20,50,220,255", "Missing original should use the thumbnail");
      const save = document.querySelector(".mlch-save");
      save.click();
      check(saved?.[0].endsWith(".png") && saved[1] === image.src, "Download source");
      document.querySelector(".mlch-copy").click();
      await waitFor(() => copied, "copy");
      check(copied.type === "image/png" && copied.size > 1000, "Clipboard image");

      const previous = image.src;
      a.component.props.value = [
        { ...first, cardUser: second.cardUser }, { ...second, cardUser: first.cardUser },
        ...a.component.props.value.slice(2)
      ];
      app.querySelector(".site-card").src = "/fallback.svg";
      await waitFor(() => !image.hidden && image.src !== previous && image.naturalWidth > 0, "updated preview");
      ctx.drawImage(image, 0, 0);
      check(pixel(100, 490) === "20,50,220,255" && pixel(500, 490) === "0,160,50,255",
        "Swapping the draft updates the share preview");
      document.body.dataset.result = "PASS";
    })().catch(error => { document.body.dataset.result = error.message; });
    </script>`;
  const image = color => `<svg xmlns="http://www.w3.org/2000/svg" width="700" height="1030"><rect width="700" height="1030" fill="${color}"/></svg>`;
  const assets = {
    "/original.svg": image("#00a032"),
    "/fallback.svg": image("#1432dc"),
    "/wrong.svg": image("#cc0000")
  };
  const server = createServer((request, response) => {
    if (request.url === "/mvp/mleague") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
    } else if (request.url === "/orical.js") {
      response.writeHead(200, { "Content-Type": "text/javascript; charset=utf-8" }).end(source);
    } else if (Object.hasOwn(assets, request.url)) {
      response.writeHead(200, { "Content-Type": "image/svg+xml" }).end(assets[request.url]);
    } else {
      response.writeHead(404).end();
    }
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  try {
    const { stdout } = await promisify(execFile)(chrome, [
      "--headless", "--no-sandbox", "--disable-background-networking", "--dump-dom", "--window-size=1200,800",
      "--virtual-time-budget=6000", "http://127.0.0.1:" + server.address().port + "/mvp/mleague"
    ], { encoding: "utf8", timeout: 20000, windowsHide: true });
    const error = stdout.match(/data-error="([^"]+)"/)?.[1] ?? "";
    assert.equal(stdout.match(/data-result="([^"]+)"/)?.[1], "PASS", error);
  } finally {
    server.close();
  }
});
