var pokiDebug = false;
var postRunDone = false;
var theDomLoaded = false;
var pokiInited = false;
var gameReadyToStart = false;
var requestedCanvas = false;
var adblocker = false;
var gameStarted = false;
var updatedScreenSize = false;
var startupTimeStr = "";
var loadProgressFrac = 0;
var fakeProgressPercentStart = 80 + Math.random() * 15;

// ---- Runtime state shared between the page shell and the WASM module ----
// What the shell currently believes the module's focus state is.
var gameFocused = true;
// Last mobile flag reported to the module (used to avoid redundant calls).
var lastMobileFlag = null;
// Pause requested through document visibility (tab hidden / minimized).
var visibilityPaused = false;
// Coalescing state for resize / fullscreen / DPR changes.
var resizeRafPending = false;
var resizeQueuedInformC = false;
var lastReportedWidth = 0;
var lastReportedHeight = 0;
var lastReportedDpr = 0;
// Throttle for re-asserting runtime state on repeated pointer interaction.
var lastReassertTime = 0;
var REASSERT_INTERVAL_MS = 250;

window.addEventListener("DOMContentLoaded", domContentLoaded);
window.addEventListener("load", function () {
  console.log("Load event received");
  if (inIframe()) {
    document.addEventListener("click", (ev) => {
      let canvas = document.getElementById("canvas");
      if (canvas) {
        canvas.focus();
      }
    });
  }
});

function inIframe() {
  try {
    return window.self !== window.top;
  } catch (e) {
    return true;
  }
}

// True only once the module is loaded and the user has actually started a game.
// Every call into the module must be gated on this so we never touch the
// module before it is ready or while the start overlay is still showing.
function moduleReady() {
  return (
    postRunDone &&
    gameStarted &&
    requestedCanvas &&
    typeof Module !== "undefined" &&
    Module &&
    Module.asm
  );
}

function updateLoadProgress() {
  let progressElement = document.getElementById("progress");
  if (progressElement) {
    progressElement.value = Math.round(
      loadProgressFrac * fakeProgressPercentStart
    );
    progressElement.max = 100;
  }
  if (loadProgressFrac >= 1) {
    console.log("Loading done");
    tryStartGame();
  }
}

function domContentLoaded() {
  initPokiSdk();
  console.log("DOM content loaded event received");
  let canvas = document.getElementById("canvas");
  canvas.addEventListener("contextmenu", stopContextMenu);
  if (!postRunDone) {
    resizeCanvas(false);
  }
  window.addEventListener("blur", () => setGameFocus(false));
  window.addEventListener("focus", () => setGameFocus(true));
  canvas.onpointerdown = beginPointerDrag;
  canvas.onpointerup = endPointerDrag;
  // Visibility drives pause/resume. Registered once here; the handler itself
  // no-ops until the module is ready and the game has started.
  document.addEventListener("visibilitychange", handleVisibilityChange);
  // resize and fullscreen transitions are funneled through one coalesced path.
  window.addEventListener("resize", onWindowResize, false);
  document.addEventListener("fullscreenchange", onFullscreenChange, false);
  document.addEventListener("webkitfullscreenchange", onFullscreenChange, false);
  if (typeof matchMedia === "function") {
    // A DPR change (cross-monitor drag, browser zoom) can happen without a
    // resize event; treat it as the same coalesced geometry update and re-arm
    // the query for the new devicePixelRatio so later changes are still seen.
    let watchDpr = function () {
      let dprQuery = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      let onDprChange = function () {
        scheduleCanvasResize(true);
        if (dprQuery.removeEventListener) {
          dprQuery.removeEventListener("change", onDprChange);
        } else if (dprQuery.removeListener) {
          dprQuery.removeListener(onDprChange);
        }
        watchDpr();
      };
      if (dprQuery.addEventListener) {
        dprQuery.addEventListener("change", onDprChange);
      } else if (dprQuery.addListener) {
        dprQuery.addListener(onDprChange);
      }
    };
    watchDpr();
  }
  theDomLoaded = true;
}

function beginPointerDrag(e) {
  let canvas = document.getElementById("canvas");
  canvas.setPointerCapture(e.pointerId);
  // Every tap/click on the canvas covers menu navigation and retry/restart
  // presses. Re-assert focus/mobile so a freshly started run can never keep a
  // stale flag (this also recovers keyboard input after a background switch).
  reassertRuntimeState();
}

function endPointerDrag(e) {
  let canvas = document.getElementById("canvas");
  canvas.releasePointerCapture(e.pointerId);
}

// Send the module a focus value, but only when the module is live and only
// when the value actually changes so blur/focus storms cannot desync it.
function setGameFocus(f) {
  if (!moduleReady()) {
    // Remember the intent for the next syncRuntimeState() (e.g. after restart).
    gameFocused = !!f;
    return;
  }
  if (gameFocused === f) {
    return;
  }
  gameFocused = !!f;
  try {
    Module.ccall("set_game_focus", "v", ["number"], [f ? 1 : 0]);
  } catch (err) {
    console.log("set_game_focus failed", err);
  }
}

function canBeGameGuid(str) {
  return str && str.match("([A-F]|[0-9]){16}");
}

function getMeta(metaName) {
  const metas = document.getElementsByTagName("meta");
  for (let i = 0; i < metas.length; i++) {
    if (metas[i].getAttribute("name") === metaName) {
      return metas[i].getAttribute("content");
    }
  }
  return "";
}

function getCSSRgb(color) {
  return `rgb(${Math.round(color[0])}, ${Math.round(color[1])}, ${Math.round(
    color[2]
  )})`;
}
let lastGradientStyleStr = "";
let lastDeepLinkLoadFraction = 0;

function getGradientStr(frac) {
  let fromColor = [frac * 0x70, frac * 0xe1, frac * 0xfd];
  let toColor = [frac * 0x00, frac * 0xa2, frac * 0xff];
  let str = `linear-gradient(135deg, ${getCSSRgb(fromColor)}, ${getCSSRgb(
    toColor
  )})`;
  return str;
}

function hideOverlayGradient() {
  var gradient = document.getElementById("gradient");
  gradient.style.display = "none";
}
var showedStartGameError = false;

function setPokiInited() {
  pokiInited = true;
}

function initPokiSdk() {
  setPokiInited();
}

function hideOverlay() {
  var playContent = document.getElementById("play_content");
  playContent.style.display = "none";
  hideOverlayGradient();
}

// Read the current coarse-pointer (touch) state as the module's mobile flag.
function currentMobileFlag() {
  return matchMedia("(pointer:coarse)").matches ? 1 : 0;
}

// Push the shell's current view of focus / mobile / size into the module.
// forceFlags re-sends focus and mobile even if their cached values are
// unchanged (used when a fresh run may have reset the module's internal
// state); forceResize makes the viewport report bypass the change guard.
function syncRuntimeState(forceFlags, forceResize) {
  if (!moduleReady()) {
    return;
  }
  let canvas = document.getElementById("canvas");
  if (canvas) {
    canvas.focus();
  }
  let mobile = currentMobileFlag();
  try {
    if (forceFlags) {
      Module.ccall("set_game_focus", "v", ["number"], [gameFocused ? 1 : 0]);
      Module.ccall("set_is_mobile", "v", ["number"], [mobile]);
    } else {
      // Focus only re-sends when the shell's notion actually changed.
      setGameFocus(gameFocused);
      if (mobile !== lastMobileFlag) {
        Module.ccall("set_is_mobile", "v", ["number"], [mobile]);
      }
    }
    lastMobileFlag = mobile;
  } catch (err) {
    console.log("syncRuntimeState flags failed", err);
  }
  // Always re-evaluate the viewport; resizeCanvas itself skips a redundant
  // report unless forceResize asks for it to be delivered regardless.
  resizeCanvas(true, !!forceResize);
}

// Lightweight, throttled re-assertion invoked on canvas interaction (which
// always precedes a menu/restart press). A pointer gesture means the window is
// actively focused, so the module's focus is re-asserted as true and the
// mobile flag is re-delivered; this repairs input loss after a background
// switch and keeps a freshly (re)started run from inheriting stale state.
// Throttling prevents spamming while a touch control is held down.
function reassertRuntimeState() {
  if (!moduleReady()) {
    return;
  }
  let now = Date.now();
  if (now - lastReassertTime < REASSERT_INTERVAL_MS) {
    return;
  }
  lastReassertTime = now;
  gameFocused = true;
  // Force the flags across (a new run may have reset module-internal state);
  // viewport is still only re-sent when its change guard says it changed.
  syncRuntimeState(true, false);
}

function startGame() {
  try {
    console.log("Registering event listeners");
    window.addEventListener("beforeunload", function (event) {
      if (moduleReady()) {
        Module.ccall("app_terminate_if_necessary", "v");
      }
    });
    window.addEventListener("unload", function (event) {
      if (moduleReady()) {
        Module.ccall("app_terminate_if_necessary", "v");
      }
    });
    console.log("Confirming accept in app");
    try {
      Module.ccall("user_accepted_and_clicked", "v");
      Module.ccall(
        "set_is_mobile",
        "v",
        ["number"],
        [matchMedia("(pointer:coarse)").matches]
      );
      lastMobileFlag = currentMobileFlag();
    } catch (err4) {}
    gameStarted = true;
    // Make the initial focus/size state explicit and guarantee the first
    // size report actually reaches the module.
    gameFocused = document.hasFocus ? document.hasFocus() : true;
    syncRuntimeState(true, true);
  } catch (err) {
    if (!showedStartGameError) {
      let foundModuleAsm = false;
      let additionalInfo = "";
      try {
        if (Module["asm"]) {
          foundModuleAsm = true;
        }
      } catch (err2) {}
      if (!foundModuleAsm) {
        additionalInfo += "Could not find Module.asm";
      }
      console.log(
        `Error when starting game. Try to reload the page. Error message: ${err}. ${additionalInfo}`
      );
      showedStartGameError = true;
    }
  }
}
var pokiStopped = true;

function pokiEnsureStop() {
  if (!pokiStopped) {
    pokiStopped = true;
  }
}

function pokiEnsureStart() {
  if (pokiStopped) {
    pokiStopped = false;
  }
}
var startGameAttempts = 0;
var tryStartGameTimeout = null;

function tryStartGame() {
  console.log("tryStartGame()", gameReadyToStart);
  if (gameReadyToStart) {
    return;
  }
  if (!postRunDone || !theDomLoaded || !pokiInited) {
    startGameAttempts++;
    if (startGameAttempts == 20) {
      return;
    }
    if (tryStartGameTimeout != null) {
      clearTimeout(tryStartGameTimeout);
    }
    tryStartGameTimeout = setTimeout(tryStartGame, startGameAttempts * 100);
    console.log("Not ready to start game yet...");
    return;
  }
  gameReadyToStart = true;
  console.log("Starting game");
  startGame();
}

function simpleLogC(str) {
  if (postRunDone) {
    Module.ccall("log_simple", "v", ["string"], [str]);
  } else {
    console.log(str);
  }
}

function appErrorC(code, str) {
  if (postRunDone) {
    Module.ccall("app_error", "v", ["number", "string"], [code, str]);
  } else {
    console.error(str, code);
  }
}

function simpleAppErrorC(str) {
  appErrorC(1, str);
}

function parseUrlArgument(name) {
  let result = "";
  let str = window.location.search;
  if (str.length > 0 && str[0] == "?") {
    var arr = str.substr(1).split("&");
    for (let i = 0; i < arr.length; i++) {
      if (arr[i].startsWith(name + "=")) {
        result = arr[i].substr(name.length + 1);
        break;
      }
    }
  }
  return result;
}

function parseUrlArgumentInt(name) {
  let str = parseUrlArgument(name);
  let parsed = parseInt(str);
  if (isNaN(parsed)) {
    return 0;
  } else {
    return parsed;
  }
}

// Visibility: hidden -> pause, visible -> resume. Never touch the module
// before the game started / module is ready, and keep resume consistent with
// the current window focus so returning to a blurred window stays paused.
function handleVisibilityChange() {
  if (!moduleReady()) {
    return;
  }
  if (document.visibilityState === "visible") {
    visibilityPaused = false;
    try {
      Module.ccall("app_resume", "v");
    } catch (err) {
      console.log("app_resume failed", err);
    }
    // Reconcile focus: the window may still be blurred when shown again.
    let focused = document.hasFocus ? document.hasFocus() : true;
    setGameFocus(focused);
  } else {
    visibilityPaused = true;
    try {
      Module.ccall("app_pause", "v");
    } catch (err) {
      console.log("app_pause failed", err);
    }
  }
}

// One coalesced entry point for every geometry change (window resize,
// fullscreen enter/exit, DPR change). A burst of resize events collapses to a
// single report using the latest requested mode, so an old size can never be
// sent after a newer one and the module is never updated twice for one change.
function scheduleCanvasResize(informC) {
  resizeQueuedInformC = resizeQueuedInformC || informC;
  if (resizeRafPending) {
    return;
  }
  resizeRafPending = true;
  let raf =
    window.requestAnimationFrame ||
    function (cb) {
      return setTimeout(function () {
        cb(performance.now());
      }, 16);
    };
  raf(function () {
    resizeRafPending = false;
    var inform = resizeQueuedInformC;
    resizeQueuedInformC = false;
    resizeCanvas(inform, false);
  });
}

function onWindowResize() {
  scheduleCanvasResize(true);
}

// Fullscreen transitions also fire resize events; route through the same
// coalesced path instead of a separate delayed report.
function onFullscreenChange() {
  // Give the browser a frame to settle the new fullscreen viewport, then let
  // the coalesced resize read the final innerWidth/innerHeight/DPR.
  scheduleCanvasResize(true);
}

// Resize the canvas element to match the window and optionally report the new
// viewport to the module. forceReport bypasses the "nothing changed" /
// "already reported once" guards so restart and fullscreen sync always land.
function resizeCanvas(informC, forceReport) {
  let iw = window.innerWidth;
  let ih = window.innerHeight;
  let dpr = window.devicePixelRatio || 1;
  let canvas = document.getElementById("canvas");
  let border = document.getElementById("canvas_border");
  canvas.width = Math.round(iw * dpr);
  canvas.height = Math.round(ih * dpr);
  border.style.marginTop = "0px";
  let gradient = document.getElementById("gradient");
  let webViewContent = document.getElementById("webview_content");
  [gradient, webViewContent].forEach((e) => {
    if (e) {
      e.style.left = "0px";
    }
  });
  [canvas, gradient, webViewContent].forEach((e) => {
    if (e) {
      e.style.width = iw + "px";
      e.style.height = ih + "px";
      e.style.borderRadius = "0px";
    }
  });
  if (informC && moduleReady()) {
    // Skip redundant reports; forceReport (restart/fullscreen) overrides.
    if (
      !forceReport &&
      updatedScreenSize &&
      canvas.width === lastReportedWidth &&
      canvas.height === lastReportedHeight &&
      dpr === lastReportedDpr
    ) {
      return;
    }
    try {
      Module.ccall(
        "update_screen_size",
        "v",
        ["number", "number", "number"],
        [canvas.width, canvas.height, dpr]
      );
      lastReportedWidth = canvas.width;
      lastReportedHeight = canvas.height;
      lastReportedDpr = dpr;
      updatedScreenSize = true;
    } catch (err) {
      console.log("update_screen_size failed", err);
    }
  }
}

function stopContextMenu(event) {
  event.preventDefault();
  return false;
}
var Module = {
  locateFile: function (path, prefix) {
    // Blob/data/http(s) URLs produced by the asset loaders are already
    // absolute; returning them verbatim keeps the module working when assets
    // are embedded as Blob URLs (local/self-contained builds).
    if (/^(blob:|data:|[a-z]+:\/\/)/i.test(path)) {
      return path;
    }
    if (prefix == "") {
      return "" + path;
    }
    return prefix + path;
  },
  preRun: [
    function () {
      console.log("preRun() called");
    },
  ],
  postRun: [
    function () {
      console.log("postRun() called");
      // Geometry/fullscreen/visibility listeners are registered once in
      // domContentLoaded and funnel through the coalesced resize path.
      if (theDomLoaded) {
        resizeCanvas(true, true);
      }
      console.log("Registering keydown listener");
      window.addEventListener("keydown", (e) => {
        if (!moduleReady()) {
          return;
        }
        // A key can also confirm a menu/restart prompt; make sure the module
        // still considers itself focused so the input is never dropped.
        setGameFocus(true);
        ccall("keydown_browser", "v", ["string"], [e.key]);
      });
      postRunDone = true;
    },
  ],
  print: (function () {
    return function (text) {
      if (arguments.length > 1)
        text = Array.prototype.slice.call(arguments).join(" ");
      console.log(text);
    };
  })(),
  printErr: function (text) {
    if (arguments.length > 1)
      text = Array.prototype.slice.call(arguments).join(" ");
    console.error(text);
  },
  canvas: (function () {
    var canvas = document.getElementById("canvas");
    canvas.addEventListener(
      "webglcontextlost",
      function (e) {
        alert("WebGL context lost. You will need to reload the page.");
        e.preventDefault();
      },
      false
    );
    requestedCanvas = true;
    return canvas;
  })(),
  setStatus: function (text) {
    if (!Module.setStatus.last)
      Module.setStatus.last = {
        time: Date.now(),
        text: "",
      };
    if (text === Module.setStatus.last.text) return;
    var m = text.match(/([^(]+)\((\d+(\.\d+)?)\/(\d+)\)/);
    var now = Date.now();
    if (m && now - Module.setStatus.last.time < 30) return;
    Module.setStatus.last.time = now;
    Module.setStatus.last.text = text;
    if (m) {
      text = m[1];
      loadProgressFrac = parseInt(m[2]) / parseInt(m[4]);
    } else {
      loadProgressFrac = 1;
    }
    updateLoadProgress();
  },
  totalDependencies: 0,
  monitorRunDependencies: function (left) {
    this.totalDependencies = Math.max(this.totalDependencies, left);
  },
};
var notifications = [];
var webViewIframe = null;
var storedScripts = [];
var webviewDomLoaded = false;
async function isUrlFound(url) {
  try {
    const response = await fetch(url, {
      method: "HEAD",
      cache: "no-cache",
    });
    return response.status === 200;
  } catch (error) {
    return false;
  }
}

function checkHintFileExist(src, li) {
  isUrlFound(src).then((found) => {
    if (found) {
      Module.ccall("hint_file_exists", "v", ["number"], [li]);
    }
  });
}

function postStored() {
  for (var i = 0; i < storedScripts.length; i++) {
    webViewIframe.contentWindow.postMessage("eval:" + storedScripts[i], "*");
  }
  storedScripts = [];
}

function onWebviewDomContentLoaded() {
  webviewDomLoaded = true;
  postStored();
}

function webViewPostMessage(message) {
  Module.ccall("app_webview_message", "v", ["string"], [message]);
}

function webViewError(type, message) {
  webViewPostMessage(`error|${type}|${message}`);
}

function webViewClose() {
  try {
    var content = document.getElementById("webview_content");
    content.style.display = "none";
    if (content.contains(webViewIframe)) {
      webviewDomLoaded = false;
      webViewIframe.contentWindow.removeEventListener(
        "DOMContentLoaded",
        onWebviewDomContentLoaded
      );
      content.removeChild(webViewIframe);
    }
    setTimeout(function () {
      // Returning from the in-app webview means the game has focus again.
      setGameFocus(true);
    }, 100);
  } catch (err) {
    webViewError("unknown", err);
  }
}

function webViewOpen(path) {
  try {
    let arr = readLocalFile(path);
    let html = new TextDecoder("utf-8").decode(arr);
    if (webviewIframe == null) {
      window.onmessage = function (e) {
        webViewPostMessage(e.data);
      };
    }
    html = html.replace("common.js", `webapp/view_common.js`);
    html = html.replace("common.css", `webapp/view_common.css`);
    var content = document.getElementById("webview_content");
    content.style.display = "block";
    webViewIframe = document.createElement("iframe");
    webViewIframe.classList.add("webview");
    webViewIframe.allowtransparency = true;
    content.appendChild(webViewIframe);
    webViewIframe.contentWindow.document.open();
    webviewDomLoaded = false;
    webViewIframe.contentWindow.addEventListener(
      "DOMContentLoaded",
      onWebviewDomContentLoaded
    );
    webViewIframe.contentWindow.document.write(html);
    webViewIframe.contentWindow.document.close();
  } catch (err) {
    webViewError("unknown", err);
  }
}

function webViewExecuteJS(jsString) {
  try {
    if (!webviewDomLoaded) {
      storedScripts.push(jsString);
    } else {
      webViewIframe.contentWindow.postMessage("eval:" + jsString, "*");
    }
  } catch (err) {
    webViewError("unknown", err);
  }
}

function getHostname() {
  let hostname = window.location.hostname.split(":")[0];
  let lengthBytes = lengthBytesUTF8(hostname) + 1;
  let stringOnWasmHeap = _malloc(lengthBytes);
  stringToUTF8(hostname, stringOnWasmHeap, lengthBytes);
  return stringOnWasmHeap;
}

function parseUrlArgumentString(name) {
  let str = parseUrlArgument(name);
  let lengthBytes = lengthBytesUTF8(str) + 1;
  let stringOnWasmHeap = _malloc(lengthBytes);
  stringToUTF8(str, stringOnWasmHeap, lengthBytes);
  return stringOnWasmHeap;
}

function writeLocalFile(buffer, pathDevice) {
  let arr = new Uint8Array(buffer);
  let stream = FS.open(pathDevice, "w");
  FS.write(stream, arr, 0, arr.length, 0);
  FS.close(stream);
}

function readLocalFile(path) {
  let stream = FS.open(path, "r");
  FS.llseek(stream, 0, 2);
  let fileSize = stream.position;
  FS.llseek(stream, 0, 0);
  let buf = new Uint8Array(fileSize);
  FS.read(stream, buf, 0, fileSize, 0);
  FS.close(stream);
  return buf;
}

function resizeModal(modal, modalContent, maxWidth) {
  let iw = window.innerWidth;
  let ih = window.innerHeight;
  let top = Math.min(0.15 * ih, 100);
  let w = Math.min(iw, maxWidth);
  modal.style.display = "block";
  modalContent.style.width = w + "px";
  modal.style.paddingTop = top + "px";
  return w;
}

function fetchUrl(url, id, useToken) {}

function adInit() {
  setTimeout(() => Module.ccall("ad_on_inited", "v"), 100);
}

function firebasePause() {}

function firebaseResume() {}

function adInterstitialLoad() {
  setTimeout(
    () => Module.ccall("ad_interstitial_on_loaded", "v", ["number"], [1]),
    100
  );
}

function adInterstitialShow() {
  Module.ccall("ad_interstitial_on_showed", "v", ["number"], [1]);
}

function adRewardedLoad() {
  setTimeout(
    () => Module.ccall("ad_rewarded_on_loaded", "v", ["number"], [1]),
    100
  );
}

function adRewardedShow() {
  pokiEnsureStop();
  Module.ccall("ad_rewarded_on_reward", "v");
  Module.ccall("ad_rewarded_on_showed", "v", ["number"], [true]);
}

function firebaseDeinit() {}

function currentTimeSecondsRound() {
  return Math.round(Date.now() / 1000);
}
