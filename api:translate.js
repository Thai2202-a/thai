export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ error: "Method Not Allowed" });
  }

  try {
    const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
    if (!GEMINI_API_KEY) {
      return res.status(500).json({ error: "Missing GEMINI_API_KEY" });
    }

    const { text, instruction, sourceLang = "zh", targetLang = "vi" } = req.body || {};
    const texts = normalizeTexts(text);
    if (!texts.length) return res.status(400).json({ error: "Thiếu text để dịch." });

    const primary = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    try {
      const out = await callGemini(texts, instruction, sourceLang, targetLang, primary, GEMINI_API_KEY);
      return res.json({ translations: out });
    } catch (e1) {
      const out = await callGemini(texts, instruction, sourceLang, targetLang, "gemini-1.5-pro", GEMINI_API_KEY);
      return res.json({ translations: out });
    }
  } catch (err) {
    console.error("API translate error:", err);
    return res.status(500).json({ error: String(err?.message || err) });
  }
}

function normalizeTexts(textField) {
  if (Array.isArray(textField)) return textField;
  if (typeof textField === "string") {
    try { const p = JSON.parse(textField); if (Array.isArray(p)) return p; } catch {}
    return [textField];
  }
  return [];
}

const LANG_NAME = { vi: "tiếng Việt", en: "tiếng Anh", zh: "tiếng Trung" };
const hasCJK = (s = "") => /[\u3400-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/.test(s);

async function callGemini(texts, instruction, sourceLang, targetLang, model, API_KEY) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${API_KEY}`;

  const srcName = LANG_NAME[sourceLang] || "ngôn ngữ gốc";
  const tgtName = LANG_NAME[targetLang] || "tiếng Việt";

  const prompt =
    "Bạn là bộ dịch phụ đề .srt. Chỉ dịch PHẦN THOẠI; không thêm bớt, không gộp/tách câu, không chèn chú thích; văn phong tự nhiên, hiện đại.\n" +
    (instruction?.trim() ? `Yêu cầu bổ sung: ${instruction.trim()}\n` : "") +
    `Nhiệm vụ: DỊCH TOÀN BỘ các câu thoại sau từ ${srcName} sang ${tgtName}.\n` +
    `Trả về DUY NHẤT JSON hợp lệ: {"translations":["...","...", ...]}.\n` +
    `Số phần tử trong "translations" PHẢI đúng bằng số câu đầu vào & theo đúng thứ tự.\n` +
    `Bên trong "translations" chỉ chứa nội dung ${tgtName}, không chú thích.\n\n` +
    "Đây là mảng JSON cần dịch:\n" + JSON.stringify(texts);

  const payload = {
    contents: [{ role: "user", parts: [{ text: prompt }] }],
    generationConfig: {
      temperature: 0.1,
      candidateCount: 1,
      maxOutputTokens: 8192,
      responseMimeType: "application/json"
    }
  };

  const r = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload)
  });

  if (!r.ok) {
    const errTxt = await r.text().catch(() => "");
    throw new Error(`Gemini HTTP ${r.status}: ${errTxt}`);
  }

  const data = await r.json();
  const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? "";

  let translations = [];
  try {
    const obj = JSON.parse(String(raw).trim());
    translations = Array.isArray(obj?.translations) ? obj.translations.map((x) => String(x ?? "")) : [];
  } catch (_) {
    translations = [];
  }

  if (translations.length !== texts.length) {
    throw new Error("Trả sai số lượng câu.");
  }
  // Nếu đích là VI/EN mà còn CJK → coi như lỗi
  if ((targetLang === "vi" || targetLang === "en") && translations.some((t) => hasCJK(t))) {
    throw new Error("Kết quả còn ký tự CJK.");
  }
  return translations;
}
