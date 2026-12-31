(function () {
  function sameOriginReferrer() {
    if (!document.referrer) return null;
    try {
      const url = new URL(document.referrer);
      return url.origin === location.origin ? url : null;
    } catch (error) {
      return null;
    }
  }

  function isMenuUrl(url) {
    const path = url.pathname.replace(/\/+$/, "") || "/";
    return path === "/" || path.endsWith("/index.html");
  }

  function canUseHistoryBack() {
    if (history.length < 2) return false;
    const referrer = sameOriginReferrer();
    if (!referrer) return false;
    return isMenuUrl(referrer) || Boolean(referrer);
  }

  function goBack(event) {
    if (!canUseHistoryBack()) return;
    event.preventDefault();
    history.back();
  }

  for (const link of document.querySelectorAll("a.back")) {
    link.addEventListener("click", goBack);
  }
})();
