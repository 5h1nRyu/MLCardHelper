(() => {
  if (location.origin !== "https://m-league.orical.jp") return;

  // Match the request rules so ORICAL sees Android before its first script runs.
  const version = "145.0.0.0";
  const userAgent = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) " +
    "Chrome/" + version + " Mobile Safari/537.36";
  const properties = {
    userAgent: { configurable: true, value: userAgent },
    appVersion: { configurable: true, value: userAgent.slice("Mozilla/".length) },
    platform: { configurable: true, value: "Linux armv8l" }
  };

  const nativeHints = navigator.userAgentData;
  if (nativeHints) {
    const mobileHints = { brands: nativeHints.brands, mobile: true, platform: "Android" };
    properties.userAgentData = {
      configurable: true,
      value: {
        ...mobileHints,
        toJSON: () => ({ ...mobileHints }),
        async getHighEntropyValues(hints) {
          const values = await nativeHints.getHighEntropyValues(hints);
          return { ...values, ...mobileHints };
        }
      }
    };
  }
  Object.defineProperties(navigator, properties);
})();
