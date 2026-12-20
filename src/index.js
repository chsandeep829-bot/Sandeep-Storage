const json = (data, status = 200, headers = {}) =>
  new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...corsHeaders(), ...headers },
  });

function corsHeaders() {
  return {
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
    "access-control-allow-headers": "authorization,content-type",
    "access-control-expose-headers": "content-type,content-length,etag",
  };
}

function validName(value) {
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(value);
}

function apiAuthorized(request, env) {
  const header = request.headers.get("authorization") || "";
  const supplied = header.startsWith("Bearer ") ? header.slice(7) : "";
  return Boolean(env.STORAGE_API_KEY && supplied && supplied === env.STORAGE_API_KEY);
}

async function telegramCall(env, method, body) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("Telegram bot token is not configured");
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, body);
  const result = await response.json();
  if (!response.ok || !result.ok) {
    throw new Error(result.description || `Telegram API request failed: ${response.status}`);
  }
  return result.result;
}

async function handle(request, env) {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders() });
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/$/, "") || "/";

  if (path === "/" || path === "/health") {
    return json({
      service: "Sandeep Storage API",
      status: "online",
      storage_backend: "Telegram private channel",
      version: "0.1.0",
      endpoints: ["/v1/buckets", "/v1/buckets/:bucket/objects", "/v1/buckets/:bucket/objects/:key"],
    });
  }

  if (!apiAuthorized(request, env)) return json({ error: "Unauthorized. Provide a valid Bearer API key." }, 401);
  if (!env.DB) return json({ error: "D1 database binding DB is not configured." }, 503);
  if (!env.TELEGRAM_CHAT_ID) return json({ error: "Telegram storage channel ID is not configured." }, 503);

  try {
    if (path === "/v1/buckets" && request.method === "GET") {
      const { results } = await env.DB.prepare(
        "SELECT name, created_at FROM buckets ORDER BY created_at DESC"
      ).all();
      return json({ buckets: results || [] });
    }

    if (path === "/v1/buckets" && request.method === "POST") {
      const body = await request.json();
      const name = String(body.name || "").toLowerCase();
      if (!validName(name)) return json({ error: "Bucket name must be 3-63 lowercase letters, numbers or hyphens, and start/end with a letter or number." }, 400);
      const createdAt = new Date().toISOString();
      try {
        await env.DB.prepare("INSERT INTO buckets (name, created_at) VALUES (?, ?)")
          .bind(name, createdAt).run();
      } catch {
        return json({ error: "Bucket already exists or could not be created." }, 409);
      }
      return json({ name, created_at: createdAt }, 201);
    }

    const bucketMatch = path.match(/^\/v1\/buckets\/([^/]+)(?:\/objects(?:\/(.*))?)?$/);
    if (!bucketMatch) return json({ error: "Not found" }, 404);
    const bucket = decodeURIComponent(bucketMatch[1]);
    if (!validName(bucket)) return json({ error: "Invalid bucket name" }, 400);
    const bucketRow = await env.DB.prepare("SELECT name FROM buckets WHERE name = ?").bind(bucket).first();

    if (path === `/v1/buckets/${bucket}` && request.method === "DELETE") {
      if (!bucketRow) return json({ error: "Bucket not found" }, 404);
      const count = await env.DB.prepare("SELECT COUNT(*) AS total FROM objects WHERE bucket = ?").bind(bucket).first();
      if (count?.total) return json({ error: "Bucket is not empty. Delete its objects first." }, 409);
      await env.DB.prepare("DELETE FROM buckets WHERE name = ?").bind(bucket).run();
      return json({ deleted: true, bucket });
    }

    if (!bucketRow) return json({ error: "Bucket not found" }, 404);
    if (path === `/v1/buckets/${bucket}/objects` && request.method === "GET") {
      const limit = Math.min(Math.max(Number(url.searchParams.get("limit") || 100), 1), 500);
      const { results } = await env.DB.prepare(
        "SELECT object_key, file_name, content_type, size, created_at FROM objects WHERE bucket = ? ORDER BY created_at DESC LIMIT ?"
      ).bind(bucket, limit).all();
      return json({ bucket, objects: results || [] });
    }

    const keyPart = bucketMatch[2];
    if (keyPart === undefined || keyPart === "") return json({ error: "Object key is required" }, 400);
    const key = decodeURIComponent(keyPart);
    if (!key || key.length > 1024) return json({ error: "Object key must be between 1 and 1024 characters" }, 400);

    if (request.method === "PUT") {
      const bytes = await request.arrayBuffer();
      if (!bytes.byteLength) return json({ error: "Empty uploads are not supported" }, 400);
      // Telegram Bot API getFile downloads are limited to 20 MB for hosted bots.
      if (bytes.byteLength > 20 * 1024 * 1024) {
        return json({ error: "File exceeds the current 20 MiB download-safe limit for Telegram hosted Bot API storage." }, 413);
      }
      const fileName = key.split("/").pop() || "object";
      const contentType = request.headers.get("content-type") || "application/octet-stream";
      const form = new FormData();
      form.append("chat_id", env.TELEGRAM_CHAT_ID);
      form.append("document", new Blob([bytes], { type: contentType }), fileName);
      form.append("caption", `Sandeep Storage | ${bucket}/${key}`);
      const sent = await telegramCall(env, "sendDocument", { method: "POST", body: form });
      const document = sent.document;
      if (!document?.file_id) throw new Error("Telegram did not return a document file ID");
      const createdAt = new Date().toISOString();
      await env.DB.prepare(
        `INSERT INTO objects (bucket, object_key, file_id, message_id, file_name, content_type, size, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(bucket, object_key) DO UPDATE SET
         file_id = excluded.file_id, message_id = excluded.message_id,
         file_name = excluded.file_name, content_type = excluded.content_type,
         size = excluded.size, created_at = excluded.created_at`
      ).bind(bucket, key, document.file_id, sent.message_id, fileName, document.mime_type || contentType, document.file_size || bytes.byteLength, createdAt).run();
      return json({ bucket, key, size: document.file_size || bytes.byteLength, content_type: document.mime_type || contentType, created_at: createdAt }, 201);
    }

    const object = await env.DB.prepare(
      "SELECT file_id, message_id, file_name, content_type, size, created_at FROM objects WHERE bucket = ? AND object_key = ?"
    ).bind(bucket, key).first();
    if (!object) return json({ error: "Object not found" }, 404);

    if (request.method === "GET") {
      const file = await telegramCall(env, "getFile", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ file_id: object.file_id }),
      });
      const fileResponse = await fetch(`https://api.telegram.org/file/bot${env.TELEGRAM_BOT_TOKEN}/${file.file_path}`);
      if (!fileResponse.ok) throw new Error("Could not retrieve file from Telegram");
      const headers = corsHeaders();
      headers["content-type"] = object.content_type || "application/octet-stream";
      headers["content-disposition"] = `attachment; filename*=UTF-8''${encodeURIComponent(object.file_name || "download")}`;
      headers["content-length"] = String(object.size);
      headers.etag = `"${object.file_id}"`;
      return new Response(fileResponse.body, { headers });
    }

    if (request.method === "DELETE") {
      await telegramCall(env, "deleteMessage", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: env.TELEGRAM_CHAT_ID, message_id: object.message_id }),
      });
      await env.DB.prepare("DELETE FROM objects WHERE bucket = ? AND object_key = ?").bind(bucket, key).run();
      return json({ deleted: true, bucket, key });
    }

    return json({ error: "Method not allowed" }, 405, { allow: "GET,PUT,DELETE,OPTIONS" });
  } catch (error) {
    return json({ error: error.message || "Internal server error" }, 502);
  }
}

export default { fetch: handle };
