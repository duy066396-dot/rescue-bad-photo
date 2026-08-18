/* Shared UI helpers — slider, toast, clipboard */

function initCompareSlider(root) {
  const wrap = root;
  if (!wrap || wrap.dataset.init) return;
  wrap.dataset.init = "1";
  const handle = wrap.querySelector(".ba-handle");
  const before = wrap.querySelector(".ba-before");
  const after = wrap.querySelector(".ba-after");
  let pos = 50;

  function setPos(p) {
    pos = Math.max(2, Math.min(98, p));
    wrap.style.setProperty("--pos", pos + "%");
    wrap.style.setProperty("--inv", (100 - pos) + "%");
  }
  setPos(50);

  function moveFromEvent(e) {
    const r = wrap.getBoundingClientRect();
    const x = (e.touches ? e.touches[0].clientX : e.clientX) - r.left;
    setPos((x / r.width) * 100);
  }

  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const onMove = (ev) => moveFromEvent(ev);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp, { once: true });
  });

  wrap.addEventListener("pointerdown", (e) => {
    if (e.target === handle) return;
    moveFromEvent(e);
  });
}

function initAllSliders(scope) {
  if (!(scope && typeof scope.querySelectorAll === "function")) scope = document;
  scope.querySelectorAll(".ba-wrap").forEach(initCompareSlider);
}

let toastTimer = null;
function toast(msg, ms) {
  let el = document.getElementById("toast");
  if (!el) {
    el = document.createElement("div");
    el.id = "toast";
    el.className = "toast";
    document.body.appendChild(el);
  }
  el.textContent = msg;
  el.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove("show"), ms || 2600);
}

async function copyText(text, label) {
  try {
    await navigator.clipboard.writeText(text);
    toast((label || "已复制") + " ✓");
    return true;
  } catch (e) {
    // 回退：隐藏 textarea + execCommand
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok2 = false;
    try { ok2 = document.execCommand("copy"); } catch (err) { ok2 = false; }
    ta.remove();
    if (ok2) { toast((label || "已复制") + " ✓"); return true; }
    toast("复制失败，请长按手动复制");
    return false;
  }
}

function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[c]));
}
