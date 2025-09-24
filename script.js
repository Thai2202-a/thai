const API_URL = "/api/translate";
let abortController = null;

const outputEl = document.getElementById("output");
const btnTranslate = document.getElementById("btnTranslate");
const btnStop = document.getElementById("btnStop");
const btnDownload = document.getElementById("btnDownload");
const loadingEl = document.getElementById("loading");
const progressWrap = document.getElementById("progressWrap");
const progressBar = document.getElementById("progressBar");
const progressPct = document.getElementById("progressPct");
const progressCount = document.getElementById("progressCount");
const toastEl = document.getElementById("toast");

// Toast
function showToast(message, type = "success") {
  let bg = "bg-green-600";
  if (type === "error") bg = "bg-red-600";
  if (type === "warn") bg = "bg-yellow-500";
  toastEl.textContent = message;
  toastEl.className =
    "fixed top-5 right-5 px-4 py-3 rounded-lg shadow-lg text-white font-medium " + bg;
  toastEl.classList.remove("hidden");
  setTimeout(() => toastEl.classList.add("hidden"), 3500);
}

// Parse SRT
function parseSRT(raw) {
  const blocks = [];
  const lines = raw.replace(/\r/g, "").split("\n");
  let i = 0;
  while (i < lines.length) {
    while (i < lines.length && lines[i].trim() === "") i++;
    if (i >= lines.length) break;
    const indexLine = lines[i++] || "";
    const timeLine = lines[i++] || "";
    const textLines = [];
    while (i < lines.length && lines[i].trim() !== "") textLines.push(lines[i++]);
    i++;
    blocks.push({ index: indexLine, time: timeLine, text: textLines.join("\n") });
  }
  return blocks;
}

// Progress
function updateProgress(done, total) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  progressBar.style.width = `${pct}%`;
  progressPct.textContent = `${pct}%`;
  progressCount.textContent = `${done}/${total}`;
}

// Batch-size rule (zh->vi = 20)
function pickBatchSize(sourceLang, targetLang) {
  const pair = `${sourceLang}->${targetLang}`;
  if (pair === "zh->vi") return 20;
  if (pair.startsWith("zh->")) return 30;
  if (pair.startsWith("en->")) return 70;
  if (pair.endsWith("->zh")) return 30;
  return 50;
}

// API call with retry
async function translateBatchWithRetry(texts, instruction, sourceLang, targetLang, signal) {
  const MAX_RETRIES = 3;
  let attempt = 0;
  while (true) {
    try {
      const res = await fetch(API_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: JSON.stringify(texts),
          instruction,
          sourceLang,
          targetLang
        }),
        signal
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      if (!Array.isArray(data.translations) || data.translations.length !== texts.length) {
        throw new Error("Batch trả sai số lượng câu.");
      }
      return data.translations;
    } catch (err) {
      if (err.name === "AbortError") throw err;
      attempt++;
      if (attempt >= MAX_RETRIES) {
        console.warn("Batch thất bại, giữ nguyên:", err);
        return texts.slice();
      }
      const delay = 500 * Math.pow(2, attempt - 1);
      await new Promise(r => setTimeout(r, delay));
    }
  }
}

// Main
async function translateSRT() {
  const file = document.getElementById("fileInput").files?.[0];
  const instruction = document.getElementById("instruction").value || "";
  const sourceLang = document.getElementById("sourceLang").value;
  const targetLang = document.getElementById("targetLang").value;

  if (!file) return showToast("⚠️ Bạn chưa chọn file .srt!", "error");
  if (sourceLang === targetLang) showToast("⚠️ Ngôn ngữ gốc và đích giống nhau!", "warn");

  btnTranslate.disabled = true;
  btnStop.disabled = false;
  btnDownload.disabled = true;
  loadingEl.classList.remove("hidden");
  progressWrap.classList.remove("hidden");
  updateProgress(0, 0);
  outputEl.textContent = "";

  abortController = new AbortController();

  const raw = await file.text();
  const blocks = parseSRT(raw);

  const speakIdx = [];
  const speakTexts = [];
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].text && blocks[i].text.trim() !== "") {
      speakIdx.push(i);
      speakTexts.push(blocks[i].text);
    }
  }

  const total = speakTexts.length;
  const BATCH_SIZE = pickBatchSize(sourceLang, targetLang);
  let done = 0;

  try {
    for (let start = 0; start < total; start += BATCH_SIZE) {
      const slice = speakTexts.slice(start, start + BATCH_SIZE);

      const translations = await translateBatchWithRetry(
        slice, instruction, sourceLang, targetLang, abortController.signal
      );

      for (let k = 0; k < translations.length; k++) {
        const globalIdx = start + k;
        const blockIdx = speakIdx[globalIdx];
        blocks[blockIdx].text = translations[k] ?? slice[k];
        done++;
        if (done % 5 === 0 || done === total) {
          updateProgress(done, total);
          outputEl.textContent = blocks.map(b => [b.index, b.time, b.text, ""].join("\n")).join("\n");
        }
      }
    }

    const finalSRT = blocks.map(b => [b.index, b.time, b.text, ""].join("\n")).join("\n");
    outputEl.textContent = finalSRT;

    showToast("✅ Dịch hoàn tất!", "success");
    btnDownload.disabled = false;
    btnDownload.onclick = () => {
      const blob = new Blob([finalSRT], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "translated.vi.srt";
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    };
  } catch (err) {
    if (err.name === "AbortError") {
      showToast("⏹ Đã dừng dịch!", "warn");
    } else {
      console.error(err);
      showToast("❌ Có lỗi xảy ra!", "error");
    }
  } finally {
    btnTranslate.disabled = false;
    btnStop.disabled = true;
    loadingEl.classList.add("hidden");
  }
}

// Stop
btnStop.addEventListener("click", () => {
  if (abortController) abortController.abort();
  btnStop.disabled = true;
  btnTranslate.disabled = false;
});

// Start
btnTranslate.addEventListener("click", translateSRT);
