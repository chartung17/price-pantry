import type { Env } from "../types";
import { extractReceiptFromImageWithAI } from "../lib/ai";
import { errorResponse, jsonResponse } from "../lib/http";

const MAX_RECEIPT_BYTES = 4_500_000;

export async function handleExtractReceipt(request: Request, env: Env): Promise<Response> {
  const contentType = request.headers.get("content-type")?.toLowerCase() ?? "";
  let imageBytes: Uint8Array | null = null;
  let mimeType = "image/jpeg";

  try {
    if (contentType.includes("multipart/form-data")) {
      const form = await request.formData();
      const file = form.get("file");
      if (!file || typeof file === "string") {
        return errorResponse("Missing 'file' field in receipt upload.", 400);
      }
      if (file.size > MAX_RECEIPT_BYTES) {
        return errorResponse("Receipt image exceeds 4.5 MB.", 413);
      }
      mimeType = file.type || "image/jpeg";
      imageBytes = new Uint8Array(await file.arrayBuffer());
    } else {
      const body = (await request.json()) as { imageBase64?: string; mimeType?: string };
      if (!body.imageBase64) {
        return errorResponse("Missing imageBase64 payload.", 400);
      }
      const clean = body.imageBase64.replace(/^data:[^;]+;base64,/, "").trim();
      const bin = atob(clean);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      if (bytes.byteLength > MAX_RECEIPT_BYTES) {
        return errorResponse("Receipt image exceeds 4.5 MB.", 413);
      }
      imageBytes = bytes;
      mimeType = body.mimeType || "image/jpeg";
    }
  } catch {
    return errorResponse("Could not read receipt image upload.", 400);
  }

  if (!imageBytes || imageBytes.byteLength === 0) {
    return errorResponse("Empty receipt image.", 400);
  }

  const result = await extractReceiptFromImageWithAI(env, imageBytes, mimeType);
  return jsonResponse({
    status: result.items.length > 0 ? "ok" : "empty",
    ...result,
    message:
      result.items.length > 0
        ? `Extracted ${result.items.length} receipt item(s). Review and save any to your personal baseline price book.`
        : env.AI
          ? "No line items could be read clearly from that receipt. Try a brighter, flat photo."
          : "Receipt vision scanning requires Cloudflare Workers AI (`npm run dev:remote` or deployed Worker)."
  });
}
