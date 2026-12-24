const base = (import.meta.env.VITE_API_URL || "http://localhost:5000/api").replace(/\/$/, "");
export async function extractAiDocument(file) {
  if (file.size > 3 * 1024 * 1024) throw new Error("Choose a document up to 3 MB.");
  const data = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
  const response = await fetch(base + "/personal/documents/extract", {
    method: "POST", credentials: "include", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: file.name, data }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.message || "Document extraction failed.");
  return result;
}
