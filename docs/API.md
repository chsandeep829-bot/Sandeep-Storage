# Sandeep Storage API (v0.1)

All API routes except `/` and `/health` require:

```http
Authorization: Bearer YOUR_STORAGE_API_KEY
```

## Health
`GET /health`

## Buckets
- `GET /v1/buckets`
- `POST /v1/buckets` with JSON `{"name":"my-bucket"}`
- `DELETE /v1/buckets/:bucket` (only when empty)

Bucket names: 3-63 lowercase letters, numbers and hyphens.

## Objects
- `GET /v1/buckets/:bucket/objects?limit=100`
- `PUT /v1/buckets/:bucket/objects/:key` with raw file bytes in the request body. Set the file MIME type in `Content-Type`.
- `GET /v1/buckets/:bucket/objects/:key` downloads the file.
- `DELETE /v1/buckets/:bucket/objects/:key`

Object keys may include nested paths. URL-encode reserved characters.

## Example upload

```bash
curl -X PUT \
  -H "Authorization: Bearer $STORAGE_API_KEY" \
  -H "Content-Type: image/png" \
  --data-binary @photo.png \
  "https://YOUR-WORKER.workers.dev/v1/buckets/media/objects/photo.png"
```

## Example download

```bash
curl -L \
  -H "Authorization: Bearer $STORAGE_API_KEY" \
  "https://YOUR-WORKER.workers.dev/v1/buckets/media/objects/photo.png" \
  -o photo.png
```

## Current limitations

This is an initial single-channel backend, not a production-certified object store. Telegram Bot API upload/download limits, Cloudflare Worker request-size/runtime limits, Telegram rate limits and channel availability apply. Keep the channel private and do not expose bot tokens. Replacing an existing key uploads a new Telegram message before updating metadata; the old Telegram message may remain and should be cleaned up. Do not use this as the only copy of critical data.
